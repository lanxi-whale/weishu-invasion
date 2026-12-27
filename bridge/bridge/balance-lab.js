import { createHash, randomUUID } from 'node:crypto';
import { GameData as AllianceGameData, itemKey } from '../game_ops/server/match/gamedata.js';
import { diyGameData } from '../game_ops/server/match/player/diy.js';
import { GameData as InvasionGameData } from '../game/server/match/gamedata.js';
import { computeBonds as allianceBonds, pieceBonds } from '../game_ops/server/match/bondsMeta.js';
import { planRedGates } from '../game/server/match/gateFormation.js';
import { computeBonds as invasionBonds } from '../game/server/match/bondsMeta.js';
import { canPlace } from '../game_ops/server/match/board.js';
import { applyOpsWave, operatorGateRoute } from '../game_ops/server/match/waves.js';
import { canPlace as invasionCanPlace } from '../game/server/match/board.js';
import { allianceSpawnSchedule, gateEntryTime, MONSTER_GATES, rankLineup } from '../game/server/match/monsterWave.js';
import { DataSource, normalizeChess, normalizeRoute } from '../game_ops/server/sim/simdata.js';
import { bondLayers as liveLayers, withGameData as withAllianceData } from '../game_ops/server/sim/content/support/index.js';
import { withGameData as withInvasionData } from '../game/server/sim/content/support/index.js';
import { cultivationOf } from '../game_ops/shared/potential.js';
import { Battle as InvasionBattle } from '../game/server/sim/Battle.js';
import { DataSource as InvasionSource } from '../game/server/sim/simdata.js';
import { GEO as invasionGeo } from '../game/shared/constants.js';
import { BOND_LAYER_CAP, layerGainRoom } from '../game_ops/shared/constants.js';
import { monsterSpawnInterval, sizeMonsterLineup } from '../game/server/match/monsterUnits.js';
import { scaleInvasionRound } from '../game/server/match/monsterBonuses.js';
import { preparationStats } from '../game/server/sim/spawnStats.js';
import { enemyKeyOfChess } from './monster-identity.js';
import { OPERATOR_GATES } from './gates.js';
import { DUEL_ROUNDS } from './duel.js';
import { readBalanceOverrides } from './balance-store.js';
import { unitBalanceForMatch } from './balance-units.js';
import { compileInvasionDefenseData } from './invasion-design.js';
import { invasionRoundScaling } from './round-scaling.js';
import { labData, MODE, VERSION } from './balance-lab-data.js';
import { inspectUnit, LabBattle, statLabels } from './balance-lab-stats.js';

const TICK_RATE = 30, MAX_STEP = 60, CAPACITY = 12, TTL_MS = 15 * 60 * 1000;
const ATTACKER = 'lab-invasion', DEFENDER = 'lab-alliance';
const directions = new Set(['LEFT', 'RIGHT', 'UP', 'DOWN']);
const fault = (message, status = 400, code = 'BALANCE_LAB_INVALID') => Object.assign(new Error(message), { status, code });
const onBoard = (r, c) => `${r},${c}`;

function readOperatorLayers(values, records) {
  if (values === undefined) return {};
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw fault('干员羁绊层数格式无效。');
  for (const [id, n] of Object.entries(values)) {
    if (!Object.hasOwn(records, id) || records[id].noStack) throw fault('请选择可叠层的干员羁绊。');
    if (!Number.isInteger(n) || n < 0 || n > BOND_LAYER_CAP) throw fault(`干员羁绊层数须为 0 到 ${BOND_LAYER_CAP} 的整数。`);
  }
  return values;
}

function activeBonds(gd, states, operator) {
  return Object.entries(states).filter(([, state]) => state.active).map(([id, { layers, tier, count }]) => {
    const record = gd.bond(id);
    const stage = record.stages?.[tier - 1];
    return { id, name: record.name, tier, count, layers, layerable: operator && !record.noStack,
      ...(stage && { stage: stage.name, thresholds: record.thresholds }),
      description: gd.allianceBondView?.[id]?.description || stage?.desc || record.desc || '' };
  });
}

function readItems(ids = [], data, isMonster, advanced) {
  if (!Array.isArray(ids) || ids.length > (isMonster ? 0 : data.equipPerChess)) throw fault('所选装备超出该单位的装备槽位。');
  const carried = [];
  for (const id of ids) {
    const item = data.equipmentIds.get(id);
    if (!item || (advanced && item.normalCarrierOnly)) throw fault('该单位无法携带所选装备。');
    const rec = data.alliance.items[id];
    const partner = rec.canFuse ? carried.findIndex(other => itemKey(other) === itemKey(rec.fuseWith)) : -1;
    if (partner >= 0 && data.equipmentIds.has(rec.fuseResult)) carried.splice(partner, 1, rec.fuseResult);
    else carried.push(id);
  }
  return carried;
}

function formation(input, data) {
  const { mapId, round = 1, seed = 1 } = input ?? {};
  const map = data.fields.get(mapId);
  if (!map) throw fault('请选择当前版本的防守地图。');
  if (!Number.isInteger(round) || round < 1 || round > DUEL_ROUNDS) throw fault('回合数超出范围。');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw fault('战斗种子无效。');
  const separateBoards = input.monsterMapId !== undefined;
  if (separateBoards && input.monsterMapId !== data.monsterMap.id) throw fault('怪物备战区无效。');
  const occupied = new Set(), retired = [];
  const readSide = (entries, roster, isMonster) => {
    if (!Array.isArray(entries) || entries.length > 32) throw fault('每方最多部署 32 个单位。');
    const pen = separateBoards && isMonster;
    const tiles = new Map((pen ? data.monsterMap : map).tiles.map(t => [onBoard(t.row, t.col), t]));
    const deploy = new Map([...tiles].map(([k, t]) => [k, t.deploy]));
    const used = pen ? new Set() : occupied;
    return entries.flatMap((piece, inputIndex) => {
      const { id, row, col, dir = 'RIGHT', advanced = false, growthPoints = 0, trainingValue = 0 } = piece ?? {};
      const record = roster.get(id);
      const species = isMonster && typeof id === 'string' && id.startsWith('chess_mon_') ? id.slice('chess_mon_'.length).replace(/_b$/, '') : null;
      if (!record && input.invasionVersion === 'legacy' && data.invasion.invasionDesign?.summonOnly.includes(species)) {
        retired.push({ id, row, col, name: data.invasion.enemies[species]?.name ?? species });
        return [];
      }
      if (!record || typeof advanced !== 'boolean' || (advanced && !record.advancedId)) throw fault('找不到该普通或进阶单位。');
      if (!directions.has(dir)) throw fault('请选择有效的朝向。');
      const key = onBoard(row, col), tile = tiles.get(key);
      if (!Number.isInteger(row) || !Number.isInteger(col) || !tile) throw fault('部署坐标超出战场。');
      if (used.has(key)) throw fault('该地块已被占用。');
      const legal = pen ? invasionCanPlace(deploy, record.placement, row, col)
        : isMonster ? (record.flying ? tile.air : tile.ground) : canPlace(deploy, record.placement, row, col);
      if (!legal) throw fault('该单位无法部署在这个地块。');
      const skills = advanced ? record.advancedSkills : record.skills;
      const skillIndex = piece.skillIndex === undefined ? skills?.find(s => s.isDefault)?.index : piece.skillIndex;
      if (skillIndex !== undefined && !skills?.some(s => s.index === skillIndex)) throw fault('该单位无法装备所选技能。');
      const lesson = record.trait?.lesson;
      if (!Number.isInteger(trainingValue) || trainingValue < 0 || trainingValue > (lesson?.cap ?? 0)) {
        throw fault('个体成长值超出该棋子的属性上限。');
      }
      const growthCap = record.trait?.growth?.thresholds.at(-1) ?? 0;
      if (!Number.isInteger(growthPoints) || growthPoints < 0 || growthPoints > growthCap) throw fault('成长点数超出该棋子可设置的范围。');
      used.add(key);
      return [{ record, advanced, chessId: advanced ? record.advancedId : id, uid: inputIndex + 1,
        inputIndex, row, col, dir, skillIndex, growthPoints, ...(lesson && { training: { [lesson.stat]: trainingValue } }),
        items: readItems(piece.items, data, isMonster, advanced), steps: [] }];
    });
  };
  return { map, round, seed, separateBoards, retired, operatorLayers: readOperatorLayers(input.operatorLayers, data.alliance.bonds),
    operators: readSide(input.operators ?? [], data.operatorIds, false),
    monsters: readSide(input.monsters ?? [], data.monsterIds, true) };
}

function playerInput(gd, pieces, playerId, compute, balance, round, layers = {}) {
  const units = pieces.map(p => {
    const rec = gd.chess(p.chessId);
    return { uid: p.uid, kind: 'chess', chessId: rec.chessId, row: p.row, col: p.col, dir: p.dir, items: p.items,
      skillIndex: p.skillIndex, ...cultivationOf(rec, null),
      ...(rec.diyFor && { diy: { charId: rec.charId, skillIndex: p.skillIndex, uniEquipId: rec.module?.id ?? null } }) };
  });
  const board = new Map(pieces.map(p => [onBoard(p.row, p.col), { kind: 'chess', uid: p.uid, id: p.chessId, items: p.items.map(id => ({ id })) }]));
  const bonds = compute(gd, { board, hand: [], layers });
  // Enter battle after the recommendation letters on this formation pay their prep-end layers.
  for (const holder of board.values()) for (const item of holder.items) {
    const buff = gd.item(item.id).buffs?.find(b => b.key === 'prep_end_act_bond');
    if (!buff) continue;
    for (const id of pieceBonds(gd, holder)) {
      const state = bonds[id];
      if (state?.active) state.layers += layerGainRoom(state.layers, buff.bb.count);
    }
  }
  return { playerId, seat: 0, units, bonds,
    ...(balance ? { unitBalance: balance } : {}),
    contentInfo: { round, kind: 'normal', shopLevel: 1, funds: 0, handUnits: 0, handChess: 0, handPieces: [], roundStats: {}, matchBands: [], teammates: [] } };
}

function gateFor(row, col) {
  const distance = ([r, c]) => Math.abs(row - r) + Math.abs(col - c);
  return distance(OPERATOR_GATES[0]) <= distance(OPERATOR_GATES[1]) ? 0 : 1;
}

function placedRoute(routes, p, goal) {
  const start = [p.row, p.col], fly = p.record.flying;
  const gate = operatorGateRoute(routes, p.gateIndex, fly);
  const path = normalizeRoute(routes[gate]);
  if (path.start[0] === p.row && path.start[1] === p.col) return path;
  // An exact waypoint continues along the rest of the round's route. A freely placed piece heads to the objective
  // from its chosen tile using native ground pathfinding or flight, without visiting the entrance behind it.
  const index = path.checkpoints.findIndex(cp => cp.type === 'MOVE' && cp.pos[0] === p.row && cp.pos[1] === p.col);
  return { motion: path.motion, start, end: path.end ?? goal, checkpoints: index < 0 ? [] : path.checkpoints.slice(index + 1) };
}

function operatorBody(def, beforeModule) {
  const stats = beforeModule && def.raw.statsBase ? normalizeChess({ ...def.raw, stats: def.raw.statsBase }).stats : def.stats;
  return { ...stats, moveSpeed: 0 };
}

function operatorSteps(ds, p, selected) {
  const normal = ds.getChess(selected.diyFor ?? p.record.id, selected.loadout);
  return [
    { stats: operatorBody(normal, true) },
    { key: 'advanced', label: '进阶身板', source: p.record.name, stats: operatorBody(selected, true) },
    { key: 'module', label: selected.raw.module?.name || '装备模组', source: p.record.name, stats: operatorBody(selected, false) },
  ];
}

function prepareMonsters(data, setup, settings, factors, defenseSource) {
  if (!setup.monsters.length) return { ranked: [], bonds: [] };
  const gd = new InvasionGameData(data.invasion, MODE);
  gd.refreshInvasionBondBalance(settings);
  const balance = unitBalanceForMatch({ gd }, settings);
  // The native preparation preview fields monster chess at their own pen positions.
  const pen = setup.separateBoards ? setup.monsters : setup.monsters.map((p, i) => ({ ...p, row: invasionGeo.FIELD.r0 + Math.floor(i / 7), col: invasionGeo.FIELD.c0 + (i % 7) }));
  const input = playerInput(gd, pen, ATTACKER, invasionBonds, balance, setup.round);
  const battle = new InvasionBattle({ data: new InvasionSource(gd.raw, null), seed: setup.seed, stageId: data.monsterMap.stageId, kind: 'normal',
    rect: invasionGeo.NORMAL_RECT, round: setup.round, modeId: MODE, timeLimit: 60, players: [input], spawns: [], routes: [],
    flags: { ...gd.dp, layerGainsEnabled: true }, quiet: true, recordEvents: false });
  battle.start();
  const units = new Map(battle.allyUnits.map(u => [u.uid, u]));
  const lineup = setup.monsters.map(p => ({ ...p, r: p.row, c: p.col, sourcePlayerId: ATTACKER }));
  const ordered = setup.separateBoards ? rankLineup(lineup, MONSTER_GATES.map(([r, c]) => ({ r, c })))
    : lineup.map(p => ({ ...p, gateIndex: gateFor(p.row, p.col) }));
  const ranked = sizeMonsterLineup(ordered, gd, settings.overrides.invasionBonds);
  const body = id => {
    const native = defenseSource.getEnemy(enemyKeyOfChess(id, gd));
    const extras = { ...native, ...balance?.enemyForms?.[id] };
    return { ...preparationStats(battle.data.getChess(id).stats), rangeRadius: extras.rangeRadius, massLevel: extras.massLevel,
      blockWeight: extras.blockCnt, tauntLevel: extras.tauntLevel, epResistance: extras.epResistance, epDamageResistance: extras.epDamageResistance };
  };
  for (const p of ranked) {
    const key = enemyKeyOfChess(p.chessId, gd);
    const prepared = units.get(p.uid).s;
    const before = { ...body(p.chessId), ...preparationStats({ ...prepared, hpRecoveryPerSec: prepared.hpRegen }) };
    const roundStats = scaleInvasionRound(before, setup.round, null, factors);
    const stats = scaleInvasionRound(before, setup.round, p.invasionBonds, factors);
    p.steps = [
      { stats: body(p.record.id) },
      { key: 'advanced', label: '进阶身板', source: p.record.name, stats: body(p.chessId) },
      { key: 'preparation', label: '备战开场效果', source: p.record.name, stats: before },
      { key: 'round', label: `第 ${setup.round} 回合倍率`, source: '怪物回合数值', stats: roundStats },
      { key: 'mon_minor_special', label: '特殊 · 身板倍率', source: '侵略羁绊', stats },
    ];
    p.enemyKey = key;
    // blockCnt on a real enemy is its blocking weight, not the number of enemies it can block.
    p.spawnStats = { ...stats, blockCnt: stats.blockWeight };
  }
  if (gd.config.invasionRuleset === 'red-gates') {
    const planned = planRedGates(ranked.map(p => ({
      uid: p.uid, count: p.count, time: gateEntryTime(p.dist, p.spawnStats.moveSpeed), stats: p.spawnStats,
      sourcePlayerId: ATTACKER, preview: { fly: p.record.flying }, attackType: gd.enemy(p.enemyKey)?.applyWay,
      invasionBonds: p.invasionBonds,
    })));
    ranked.forEach((p, index) => {
      p.entryTime = planned[index].time;
      p.spawnStats = planned[index].stats;
      p.invasionBonds = planned[index].invasionBonds;
      p.steps.push({ key: 'redGate', label: '个体成长与红门接力', source: p.record.name, stats: p.spawnStats });
    });
  }
  return { ranked, bonds: activeBonds(gd, input.bonds, false) };
}

function invasionWave(template, monsters, gd) {
  const arrivals = monsters.map(p => ({
    uid: p.uid, batch: p.batch, time: p.entryTime ?? gateEntryTime(p.dist, p.spawnStats.moveSpeed), count: p.count, interval: monsterSpawnInterval,
    preview: { gate: p.gateIndex ? 'lower' : 'upper', fly: p.record.flying }, enemyKey: p.enemyKey,
    stats: p.spawnStats, sourcePlayerId: ATTACKER, invasionBonds: p.invasionBonds,
  }));
  const spawns = allianceSpawnSchedule(arrivals, gd.combatTimeScale);
  const version = monsters[0]?.invasionBonds.version;
  const lockedWave = { spawns, ...(version && {
    invasionVersion: version, invasionDigest: createHash('sha256').update(JSON.stringify(spawns)).digest('hex'),
  }) };
  return applyOpsWave(template ?? { routes: [] }, lockedWave, gd);
}

function startSession(setup, data, settings, scaling) {
  const gd = new AllianceGameData(data.invasion.invasionDesign ? compileInvasionDefenseData(data.alliance) : data.alliance, MODE);
  gd.refreshAllianceBondBalance(settings);
  const ds = new DataSource(gd.raw, null);
  const input = playerInput(diyGameData(gd, data.diyRecords), setup.operators, DEFENDER, allianceBonds,
    unitBalanceForMatch({ gd }, settings), setup.round, setup.operatorLayers);
  const { ranked: monsters, bonds: monsterBonds } = withInvasionData(data.invasion, () => prepareMonsters(data, setup, settings, scaling.curve[setup.round] ?? {}, ds));
  const template = gd.wave(gd.roundCfg(setup.round)?.template);
  const wave = setup.separateBoards ? invasionWave(template, monsters, gd) : { routes: template?.routes ?? [], spawns: [] };
  const routes = [...wave.routes];
  return withAllianceData(gd.raw, () => {
    const options = { data: ds, seed: setup.seed, stageId: setup.map.id, rect: setup.map.rect, kind: 'normal',
      modeId: MODE, round: setup.round, players: [input], spawns: wave.spawns, routes, fieldId: 'balance-lab',
      enemyOverrides: template?.overrides ?? {}, waveId: template?.id,
      timeLimit: gd.combatTimeLimit(setup.round), quiet: true, recordEvents: true, flags: { ...gd.dp, layerGainsEnabled: true, duelGateLeaks: true } };
    const battle = new LabBattle(options);
    battle.observeEnemies();
    const invasionEffects = [];
    if (data.invasion.invasionDesign) battle.on('invasionDesignEffect', event => {
      if (invasionEffects.length === 200) invasionEffects.shift();
      invasionEffects.push(event);
    });
    const placed = new Map();
    for (const u of battle.allyUnits) {
      const p = setup.operators.find(p => p.uid === u.uid);
      if (!p || u.kind !== 'op') continue;
      p.steps = operatorSteps(battle.data, p, u.def);
      placed.set(u, p);
    }
    const byUid = new Map(monsters.map(p => [p.uid, p]));
    const sourceByBonds = new Map(wave.spawns.map(s => [s.invasionBonds, { ...byUid.get(s.lineup.uid), row: s.pos[0], col: s.pos[1] }]));
    if (sourceByBonds.size) battle.on('deploy', ({ unit }) => {
      const source = sourceByBonds.get(unit.invasionBonds);
      if (source && !unit.invasionSummon) placed.set(unit, source);
    });
    battle.start();
    const spawnPlan = wave.spawns.map(s => {
      const p = byUid.get(s.lineup.uid);
      return { inputIndex: p.inputIndex, gate: s.preview.gate, batch: s.lineup.batch, count: s.count,
        from: [p.row, p.col], gatePos: MONSTER_GATES[p.gateIndex], entryTime: p.entryTime ?? gateEntryTime(p.dist, p.spawnStats.moveSpeed),
        time: s.time, interval: s.interval, start: s.pos,
        ...(s.invasionBonds.version && { rules: s.invasionBonds }) };
    });
    const monsterPreviews = [];
    // A separate field samples entry attributes without adding preview enemies to the live battle or consuming its RNG.
    if (wave.spawns.length) {
      const preview = new LabBattle({ ...options, recordEvents: false, players: [{ ...input, units: [], bonds: {} }], spawns: [] });
      preview.observeEnemies();
      preview.start();
      for (const spawn of wave.spawns) {
        const p = byUid.get(spawn.lineup.uid);
        const unit = preview.spawnEnemy(p.enemyKey, { ...spawn, ownerPlayerId: DEFENDER, _scheduled: true });
        monsterPreviews[p.inputIndex] = { ...inspectUnit(unit, p, data, preview), row: p.row, col: p.col, dir: p.dir };
      }
    }
    const [goal] = battle.grid.specialTiles('end');
    for (const p of setup.separateBoards ? [] : monsters) {
      const start = [p.row, p.col], route = placedRoute(routes, p, goal);
      // Initial enemies are scheduled stage units, even though the editor selects custom starting tiles.
      const unit = battle.spawnEnemy(p.enemyKey, { pos: start, route, stats: p.spawnStats, invasionBonds: p.invasionBonds,
        sourcePlayerId: ATTACKER, ownerPlayerId: DEFENDER, _scheduled: true, inTotal: true });
      if (unit) placed.set(unit, p);
    }
    return { sessionId: randomUUID(), battle, placed, data, raw: gd.raw, mapId: setup.map.id, round: setup.round, monsterPreviews, spawnPlan, retired: setup.retired,
      operatorBonds: activeBonds(gd, input.bonds, true), monsterBonds, invasionEffects, invasionDigest: wave.invasionDigest, balanceRevision: settings.revision, scalingRevision: scaling.revision };
  });
}

function takeEvents(battle, events) {
  const ev = battle.drainEvents();
  if (ev.length) events.push({ gt: Math.round(battle.time * 1000) / 1000, ev });
}

function presentation(battle, events, initial = false) {
  const { t: gt, ...snapshot } = battle.snapshot();
  return { ...(initial && { field: battle.fieldMeta() }), snapshot: { ...snapshot, gt }, events };
}

function state(s) {
  const { battle, placed } = s;
  const visible = new Set(placed.keys());
  for (const u of battle.units) if (u.kind !== 'device' && !u.removed && (u.alive || u.deployed)) visible.add(u);
  return { sessionId: s.sessionId, mapId: s.mapId, round: s.round, tick: battle.tickCount, time: battle.time,
    finished: battle.finished, reason: battle.reason ?? null, killed: battle.killed, leaked: battle.leakedCount, simErrors: battle.errorCount,
    balanceRevision: s.balanceRevision, scalingRevision: s.scalingRevision, statLabels, monsterPreviews: s.monsterPreviews, spawnPlan: s.spawnPlan,
    presentation: s.presentation,
    ...(s.retired.length && { retired: s.retired }),
    ...(s.data.invasion.invasionDesign && {
      invasionVersion: s.data.invasion.invasionDesign.version, invasionDigest: s.invasionDigest,
      invasionEffects: s.invasionEffects.slice(), growthCredits: [...(battle.invasionGrowthCredits?.values() ?? [])],
    }),
    bonds: { operators: s.operatorBonds.map(b => ({ ...b, layers: liveLayers(battle, DEFENDER, b.id) })), monsters: s.monsterBonds },
    units: [...visible].map(u => inspectUnit(u, placed.get(u), s.data, battle)) };
}

export function createBalanceLab({ readBalance = readBalanceOverrides, readScaling = invasionRoundScaling, revised = false } = {}) {
  const sessions = new Map();
  // A single idle timer per session releases abandoned battles even when no one opens the panel again.
  const remove = id => {
    const session = sessions.get(id);
    if (session) clearTimeout(session.timer);
    sessions.delete(id);
  };
  function touch(s) {
    if (s.timer) s.timer.refresh();
    else { s.timer = setTimeout(() => remove(s.sessionId), TTL_MS); s.timer.unref(); }
  }
  function lookup(id) {
    const s = sessions.get(id);
    if (!s) throw fault('测试场已关闭或过期，请重新摆阵。', 404, 'BALANCE_LAB_NOT_FOUND');
    return s;
  }
  return {
    options() {
      const { maps, operators, monsters, monsterMap, equipment, equipPerChess, invasion } = labData({ revised });
      const result = structuredClone({ maps, operators, monsters, monsterMap, equipment, equipPerChess,
        rounds: DUEL_ROUNDS, tickRate: TICK_RATE, statLabels, version: VERSION });
      const enemyForms = unitBalanceForMatch({ gd: { raw: invasion } }, readBalance())?.enemyForms;
      if (enemyForms) for (const card of result.monsters) {
        for (const [id, reach] of [[card.id, card.range], [card.advancedId, card.advancedRange]]) {
          const radius = enemyForms[id]?.rangeRadius;
          if (reach?.mode === 'radius' && Number.isFinite(radius)) reach.radius = radius;
        }
      }
      return result;
    },
    create(body) {
      if (sessions.size >= CAPACITY) throw fault('同时运行的测试场已达上限，请关闭一个测试场再试。', 429, 'BALANCE_LAB_LIMIT');
      const data = labData({ revised }), setup = formation(body, data);
      const session = startSession(setup, data, readBalance(), readScaling());
      const events = [];
      takeEvents(session.battle, events);
      session.presentation = presentation(session.battle, events, true);
      const snapshot = state(session);
      sessions.set(session.sessionId, session);
      touch(session);
      return snapshot;
    },
    step({ sessionId, ticks, fromTick } = {}) {
      const s = lookup(sessionId);
      if (!Number.isInteger(ticks) || ticks < 0 || ticks > MAX_STEP || (fromTick !== undefined && (!Number.isSafeInteger(fromTick) || fromTick < 0))) {
        throw fault('推进帧数或起始帧无效。');
      }
      touch(s);
      return withAllianceData(s.raw, () => {
        if (ticks && !s.battle.finished && (fromTick === undefined || fromTick === s.battle.tickCount)) {
          const events = [];
          for (let i = 0; i < ticks && !s.battle.finished; i++) {
            s.battle.step();
            takeEvents(s.battle, events);
          }
          s.presentation = presentation(s.battle, events);
        }
        return state(s);
      });
    },
    close({ sessionId } = {}) {
      remove(sessionId);
      return { closed: true };
    },
  };
}
