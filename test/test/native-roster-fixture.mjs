import '../bridge/invasion-default.js';
import { compileInvasionData, compileInvasionDefenseData } from '../bridge/invasion-design.js';
import { getVersionData as redData } from '../game/server/data.js';
import { getVersionData as blueData } from '../game_ops/server/data.js';
import { GameData } from '../game/server/match/gamedata.js';
import { LOBBY_DEFAULT_VERSION } from '../game/shared/versions.js';
import { Battle as Blue } from '../game_ops/server/sim/Battle.js';
import { Battle as Red } from '../game/server/sim/Battle.js';
import { DataSource as RedSource } from '../game/server/sim/simdata.js';
import { DataSource as BlueSource } from '../game_ops/server/sim/simdata.js';
import { chessRec, flatStage } from '../game_ops/test/helpers/battleHarness.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
export { Blue, Red };
const dummy = chessRec({ id:'gate_target', stats:{maxHp:500000, atk:0, def:0, res:0, blockCnt:25}, skill:null });
const defenders = {chess:{[dummy.chessId]:dummy}};

export function rosterFixture(version = LOBBY_DEFAULT_VERSION) {
  const red = compileInvasionData(redData(version));
  const blue = compileInvasionDefenseData(blueData(version));
  const sources = new Map([[Blue,new BlueSource(defenders,new BlueSource(blue))],[Red,new RedSource(defenders,new RedSource(red))]]);
  const gd = new GameData(red, 'mode_multi_normal');
  function field(Battle = Blue) {
    const b = new Battle({ data:sources.get(Battle), stage:flatStage(), rect:{r0:9,r1:12,c0:0,c1:20}, timeLimit:75, autoFinish:false,
      players:[{playerId:'ops',coords:'field',units:[
        {uid:1,chessId:dummy.chessId,row:9,col:12}, {uid:2,chessId:dummy.chessId,row:9,col:11}, {uid:3,chessId:dummy.chessId,row:10,col:12},
      ]}],
    });
    const events=[];
    b.on('invasionDesignEffect', e=>events.push(e));
    b.start();
    return {b,events,target:b.allyUnits[0],other:b.allyUnits[1]};
  }
  const match = Object.assign(Object.create(MatchCombat.prototype), { gd, round: 2, players: new Map(), disabledBonds: [] });

  function wave(id, gold = false, uid = 1) {
    const card = gd.chess('chess_mon_enemy_' + id);
    const chessId = gold ? card.goldenId : card.chessId;
    const result = match._monsterWavePayload([{ uid, chessId, sourcePlayerId: 'red', r: 16, c: 8 }]);
    return result.spawns.find(s => s.uid === uid);
  }

  function deploy(b, id, gold = false, pos = [9, 12], adjust = {}) {
    const s = wave(id, gold, b.enemies.length + 1);
    return b.spawnEnemy(s.enemyKey, { pos, route: {start: pos, end: [9, 2], motion: s.preview.fly ? 'FLY' : 'WALK', checkpoints: []},
      stats: { ...s.stats, ...adjust }, sourcePlayerId: 'red', invasionBonds: s.invasionBonds });
  }
  return { field, wave, deploy, red, blue };
}
export const { field, wave, deploy } = rosterFixture();
