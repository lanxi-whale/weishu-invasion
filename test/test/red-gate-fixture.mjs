import assert from 'node:assert/strict';
import '../bridge/invasion-default.js';
import { compileInvasionData, compileInvasionDefenseData, invasionDesign as design } from '../bridge/invasion-design.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as defenseData } from '../game_ops/server/data.js';
import { GameData } from '../game/server/match/gamedata.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { Battle as Blue } from '../game_ops/server/sim/Battle.js';
import { Battle as Red } from '../game/server/sim/Battle.js';
import { DataSource } from '../game_ops/server/sim/simdata.js';
import { chessRec, enemyRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';

const version = 'act3autochess@V3_1_1', gd = new GameData(compileInvasionData(getVersionData(version)), 'mode_multi_normal');
const rect = { r0: 9, r1: 12, c0: 0, c1: 20 };
const dummy = chessRec({ id:'gate_target', stats:{maxHp:500000, atk:0, def:0, res:0, blockCnt:25}, skill:null });
const data = new DataSource({chess:{[dummy.chessId]:dummy}},new DataSource(compileInvasionDefenseData(defenseData(version))));
function field(Battle=Blue) {
  const b = new Battle({ data, stage:flatStage(), rect, timeLimit:75, autoFinish:false, players:[
    {playerId:'ops',coords:'field',units:[{uid:1,chessId:dummy.chessId,row:9,col:12},
      {uid:2,chessId:dummy.chessId,row:9,col:11},{uid:3,chessId:dummy.chessId,row:10,col:12}]},
  ]});
  const events=[];
  b.on('invasionDesignEffect', e=>events.push(e));
  b.start();
  return {b,events,target:b.allyUnits[0],other:b.allyUnits[1]};
}
function entries(rows) {
  const m=Object.assign(Object.create(MatchCombat.prototype),{gd, round:2, players:new Map(), disabledBonds:[]});
  const line=rows.map(([id,col=7,row=16],i)=>({uid:i+1, chessId:'chess_mon_enemy_'+id,sourcePlayerId:'red',r:row,c:col}));
  const {spawns}=m._monsterWavePayload(line);
  return line.map(c=>spawns.find(s=>s.uid===c.uid));
}
function spawn(b, wave, pos=[9,12], native=false) {
  const key=native?wave.enemyKey:'test_gate';
  return b.spawnEnemy(key,{pos,route:{start:pos,end:[9,2],motion:'WALK',checkpoints:[]},stats:wave.stats,
    sourcePlayerId:'red',invasionBonds:wave.invasionBonds,...(!native && {def:enemyRec({key,hp:10000,atk:600,applyWay:'MELEE'})})});
}
const hit=(b,source,target,amount=100,type='true')=>b.dealDamage({source,target,amount,type,isAttack:true,attackType:'NORMAL'});
function advance(b,seconds) {const time = b.time+seconds;while(!b.finished && b.time<time)b.step();assert.equal(b.errorCount,0,JSON.stringify(b.errors.map(e=>[e.label,e.who,e.message,e.stack?.split('\n').slice(0,2)])));}

export { Blue, Red, gd, design, field, entries, spawn, hit, advance };
