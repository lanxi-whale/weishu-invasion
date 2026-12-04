import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { PlayerAcquire } from '../game/server/match/player/acquire.js';
import { createDuel, duelSource, growthFromBattle, readDuel, removeDuel } from '../bridge/duel.js';
import { makeMatch as makeDefense } from '../game_ops/test/match/harness.js';
import { planUnite } from '../game_ops/server/match/unite.js';
import { buildBattleSpec, createBattleFromSpec } from '../game_ops/server/sim/spec.js';
import { creditInvasionGrowth, lockInvasionGrowthWave } from '../game/server/match/invasionGrowth.js';
import { compileInvasionData } from '../bridge/invasion-design.js';
import { SoloOpponent } from '../bridge/soloOpponent.js';
import { getVersionData } from '../game/server/data.js';
import { getVersionData as defenseData } from '../game_ops/server/data.js';
import { makeMatch } from '../game/test/match/harness.js';

const trait = { id: 'trait_boar', growth: { thresholds: [1, 3] } };
const record = { baseId: 'chess_mon_boar', invasionTrait: trait.id };
const gd = { config: { monsterOnly: true }, raw: { invasionDesign: { traits: { boar: trait } } },
  chess: (id) => id === 'boar' ? record : null };
const entry = (seat, uid, traitId = trait.id) => ({ seat, uid, traitId });
const spawn = (seat, uid, rule = trait) => ({ sourcePlayerId: seat, invasionBonds: { version: 'invasion-v2', seat, sourceUid: uid, trait: rule } });

function matchFixture() {
  const a = { uid: 1, kind: 'chess', id: 'boar' };
  const b = { uid: 2, kind: 'chess', id: 'boar' };
  const makePlayer = (playerId, piece) => ({
    playerId, alive: true, gd, board: new Map([['16,6', piece]]),
    find: (uid) => playerId === 'a' && uid === a.uid ? { piece: a } : playerId === 'b' && uid === b.uid ? { piece: b } : null,
    dirty() { this.dirtied = (this.dirtied ?? 0) + 1; },
  });
  const players = new Map([['a', makePlayer('a', a)], ['b', makePlayer('b', b)]]);
  return { a, b, match: { gd, players, round: 5, phase: 'COMBAT' } };
}

test('the authored wave validates seat, identity and trait and pays once despite multiple bodies or duplicate callbacks', () => {
  const { a, b, match } = matchFixture();
  lockInvasionGrowthWave(match, [spawn('a', 1), spawn('a', 1), spawn('b', 2)]);
  creditInvasionGrowth(match, [entry('b', 1), entry('a', 2), entry('b', 2, 'wrong-trait')]);
  assert.equal(a.invasionGrowth, undefined);
  assert.equal(b.invasionGrowth, undefined);
  creditInvasionGrowth(match, [entry('a', 1), entry('a', 1)]);
  creditInvasionGrowth(match, [entry('a', 1)]);
  assert.equal(a.invasionGrowth, 1);
  assert.equal(b.invasionGrowth, undefined);
  assert.equal(match.players.get('a').dirtied, 1);
});

test('progress does not pay outside its wave, keeps the same piece and clamps to its last threshold', () => {
  const { a, match } = matchFixture();
  a.invasionGrowth = 2;
  lockInvasionGrowthWave(match, [spawn('a', 1)]);
  match.round++;
  creditInvasionGrowth(match, [entry('a', 1)]);
  assert.equal(a.invasionGrowth, 2);
  lockInvasionGrowthWave(match, []);
  creditInvasionGrowth(match, [entry('a', 1)]);
  assert.equal(a.invasionGrowth, 2);
  match.round++;
  lockInvasionGrowthWave(match, [spawn('a', 1)]);
  match.phase = 'RESULT';
  creditInvasionGrowth(match, [entry('a', 1)]);
  assert.equal(a.invasionGrowth, 2);
  match.phase = 'UNITE';
  creditInvasionGrowth(match, [entry('a', 1)]);
  assert.equal(a.invasionGrowth, 3);
  match.round++;
  lockInvasionGrowthWave(match, [spawn('a', 1)]);
  creditInvasionGrowth(match, [entry('a', 1)]);
  assert.equal(a.invasionGrowth, 3);
});

test('sold, transformed and newly acquired instances cannot use a different piece’s locked growth credit', () => {
  const { a, match } = matchFixture();
  lockInvasionGrowthWave(match, [spawn('a', 1)]);
  a.id = 'something-else';
  creditInvasionGrowth(match, [entry('a', 1)]);
  const next = { uid: 3, kind: 'chess', id: 'boar' };
  match.players.get('a').find = () => ({ piece: next });
  creditInvasionGrowth(match, [entry('a', 1), entry('a', 3)]);
  assert.equal(a.invasionGrowth, undefined);
  assert.equal(next.invasionGrowth, undefined);
});

test('normal settlement collects only completed server battle credits', () => {
  const proof = entry('a', 1);
  const field = { battle: { finished: true, invasionGrowthCredits: new Map([['a:1', proof]]) } };
  const result = { reason: 'cleared', errors: 0 };
  assert.deepEqual(growthFromBattle(field, result), [proof]);
  assert.deepEqual(growthFromBattle(field, { ...result, reason: 'timeout' }), [proof]);
  assert.deepEqual(growthFromBattle(field, { ...result, reason: 'forced' }), []);
  assert.deepEqual(growthFromBattle(field, { ...result, synthetic: true }), []);
  assert.deepEqual(growthFromBattle(field, { ...result, errors: 1 }), []);
  assert.deepEqual(growthFromBattle({ ...field, cc: true }, result), []);
  assert.deepEqual(growthFromBattle({ ...field, cc: true, resultSource: 'server' }, result), [proof]);
  assert.deepEqual(growthFromBattle({ ...field, failed: true }, result), []);
  assert.deepEqual(growthFromBattle({ battle: { ...field.battle, finished: false } }, result), []);
  assert.deepEqual(growthFromBattle({ result: { invasionGrowthCredits: [proof] } }, result), []);
});

test('an actual chess merge carries the greatest consumed growth value only', () => {
  const acquire = PlayerAcquire.prototype;
  const hand = [1, 2].map((n) => ({ uid: n, kind: 'chess', id: 'boar', invasionGrowth: n, items: [] }));
  const match = { tickerFor() {}, dispatch() {} };
  const owner = {
    gd: { ...gd, mergeCount: () => 3, goldenIdOf: () => 'boar_b', isGolden: (id) => id === 'boar_b', baseIdOf: () => 'boar',
      goldenCopies: 3, band: () => null, tierOf: () => 5, sellPrice: () => 1 },
    m: match, board: new Map(), stats: {},
    _chessLocations: () => hand.map((piece) => ({ area: 'hand', piece })),
    _detach() {}, removeTokensOf() {}, fieldRecord() {}, stow: () => 'hand', checkItemMerges() {}, pushRewardOffer() {},
    poolOf: () => ({ take: () => 0 }),
    newPiece: (kind, id) => ({ uid: 4, kind, id, meta: {}, items: [] }),
  };
  const originalChess = owner.gd.chess;
  owner.gd.chess = (id) => id === 'boar_b' ? record : originalChess(id);
  const elite = acquire._mergeChess.call(owner, 'boar', { uid: 3, kind: 'chess', id: 'boar', items: [] });
  assert.equal(elite.invasionGrowth, 2);
  assert.equal(elite.uid, 4);
});

test('the actual lineup includes the piece’s existing growth while keeping its original identity', () => {
  const { a, match } = matchFixture();
  a.invasionGrowth = 2;
  const player = match.players.get('a');
  Object.assign(match, {
    gd: { ...gd, band: () => null }, alivePlayers: () => [player],
    _unitBattleStatsOf: () => new Map(),
  });
  const [row] = MatchCombat.prototype._monsterLineup.call(match);
  assert.equal(row.uid, a.uid);
  assert.equal(row.growthPoints, 2);
  assert.equal(row.sourcePlayerId, player.playerId);
});

test('a solo boar earns its first point from a native collision, despite a two-body wave', (t) => {
  const version = 'act3autochess@V3_1';
  const boarId = 'chess_mon_enemy_1309_mhboar_2';
  const h = makeMatch({ mode: 'solo', modeId: 'mode_single_6', seed: 7, data: compileInvasionData(getVersionData(version)) });
  const { m } = h;
  t.after(() => m.dispose());
  m.version = version;
  h.start().toPrep(1, { band: 'band_copy' });
  h.setStage('act3autochess_m02');
  const [owner] = m.alivePlayers();
  // Make the 5-tier card available without waiting on the shop's random offers.
  assert.ok(m.pool.has(boarId));
  owner.shop.level = 5;
  owner.shop.slots[0] = { kind: 'chess', id: boarId, basePrice: 5 };
  owner.funds = 20;
  assert.deepEqual(m.handle(owner.playerId, { t: 'g.buy', slot: 0 }), { ok: true });
  const boar = owner.allChess().find(piece => piece.id === boarId);
  assert.ok(boar);
  owner.board.clear();
  assert.deepEqual(m.handle(owner.playerId, { t: 'g.move', uid: boar.uid, to: { area: 'board', row: 13, col: 8 }, dir: 'RIGHT' }), { ok: true });

  m._soloOpponent = new SoloOpponent(m, 'ops');
  const defense = m._soloOpponent.prepare(1);
  const defender = defense.order[0];
  // The lower route starts at (9,10). Give the boar at least two tiles of run-up and a live blocker.
  defender.board.clear();
  defender.board.set('9,5', defender.newPiece('chess', 'chess_char_1_02_b', { dir: 'RIGHT' }));
  defender.recompute();
  m.startCombat();
  const { battle } = m.fields[0];
  assert.equal(m.phase, 'COMBAT');
  assert.equal(boar.invasionGrowth, undefined);
  assert.ok(m._invasionGrowthWave.eligible.has(JSON.stringify([owner.playerId, boar.uid])));
  const bodies = [];
  battle.on('enemySpawn', ({ enemy }) => {
    if (enemy.invasionBonds?.sourceUid === boar.uid) bodies.push(enemy);
  });
  assert.ok(h.run(() => m.phase === 'SETTLE'));
  assert.equal(m.errorCount + defense.errorCount + battle.errorCount, 0);
  assert.equal(bodies.length, 2);
  assert.equal(boar.invasionGrowth, 1);
  const [next] = m._monsterLineup(owner.seat);
  assert.equal(next.growthPoints, 1);
});


test('4v4 locks a signed lane and pays actual defense evidence to its monster seat', (t) => {
  const version = 'act3autochess@V3_1';
  const boarId = 'chess_mon_enemy_1309_mhboar_2';
  const duel = createDuel({ ops: [0, 1, 2, 3], monster: [0, 1, 2, 3] });
  const red = makeMatch({ mode: 'coop', humans: 4, seed: 4,
    data: compileInvasionData(getVersionData(version)) });
  const blue = makeDefense({ mode: 'coop', humans: 4, seed: 4, clientCombat: true, clients: false,
    data: defenseData(version) });
  t.after(() => { red.m.dispose(); blue.m.dispose(); removeDuel(duel); });
  const rm = red.m, bm = blue.m;
  rm.version = bm.version = version;
  rm.opts.duel = bm.opts.duel = duel;
  rm.round = bm.round = 2;
  rm.phase = bm.phase = 'PREP';
  red.setStage('act3autochess_m02');
  blue.setStage('act3autochess_m02');
  for (const m of [rm, bm]) m.wave = { timeLimit: 45, routes: [], spawns: [] };
  const attacker = rm.order[2], recipient = bm.order[1];
  const boar = attacker.newPiece('chess', boarId);
  attacker.board.set('13,8', boar);
  const op = recipient.newPiece('chess', 'chess_char_1_02_b', { dir: 'RIGHT' });
  recipient.board.set('9,5', op);
  for (const ps of [...rm.order, ...bm.order]) ps.recompute();
  rm.startCombat();
  bm.startCombat();
  assert.equal(bm.phase, 'COMBAT');
  assert.equal(bm.fields.find(f => f.players.includes(recipient.playerId)).mode, 'server');
  const laneId = duelSource(duel, 2, attacker.seat);
  const expectedWave = readDuel(duel, 'round-2-lineups');
  const signature = expectedWave.rules[attacker.seat];
  const recipientField = bm.fields.find(f => f.players.includes(recipient.playerId));
  const { spec } = recipientField;
  assert.deepEqual(spec.flags.invasionRound, { version: signature.invasionVersion, sourceId: laneId, digest: signature.invasionDigest });
  assert.equal(spec.spawns[0].invasionBonds.sourceUid, boar.uid);
  assert.equal(spec.spawns[0].invasionBonds.growthPoints, 0);
  const replay = createBattleFromSpec(JSON.parse(JSON.stringify(spec)), bm.ds);
  while (!replay.finished) replay.step();
  assert.deepEqual(replay.fieldMeta().invasionRound, spec.flags.invasionRound);
  assert.deepEqual([...replay.invasionGrowthCredits.values()], [{ seat: attacker.playerId, uid: boar.uid,
    traitId: spec.spawns[0].invasionBonds.trait.id }]);
  assert.ok(blue.run(() => bm.phase === 'SETTLE'));
  assert.ok(red.run(() => rm.phase === 'SETTLE'));
  assert.equal(boar.invasionGrowth, 1);
  assert.equal(rm.order[0].allChess().some(piece => piece.invasionGrowth), false);
});

test('联防 replay carries a piece usage limit and remaining cooldown but gives different pieces their own flags', () => {
  const ops = makeDefense({ mode: 'coop', humans: 2, seed: 4, clientCombat: true, clients: false,
    data: defenseData('act3autochess@V3_1') });
  const { m } = ops;
  const duel = createDuel({ ops: [0, 1], monster: [0, 1] });
  try {
    m.opts.duel = duel;
    m.round = 1;
    ops.setStage('act3autochess_m02');
    const [leaker, helper] = m.order;
    const owner = { seat: 'red', uid: 7, trait: { id: 'trait_2002', growth: { thresholds: [1, 2] } } };
    const info = { version: 'invasion-v2', species: 'enemy_2002_bearmi', seat: owner.seat, sourceUid: owner.uid, gate: 'lower',
      trait: owner.trait, tiers: {}, members: [] };
    const lane = { version: 'invasion-v2', sourceId: duelSource(duel, 1, 0), digest: 'a'.repeat(64) };
    const normal = m.newBattle({ seed: 1, stageId: m.stageId, rect: { r0: 9, r1: 12, c0: 0, c1: 10 }, kind: 'normal',
      flags: { duelGateLeaks: true, invasionRound: lane }, players: [leaker.battleInput()], timeLimit: 45 });
    normal.start();
    const source = normal.spawnEnemy(info.species, { sourcePlayerId: owner.seat, invasionBonds: info });
    const api = normal._invasionDesign;
    assert.equal(api.take(source, 'piece once', { limit: 1 }), true);
    assert.equal(api.take(source, 'remaining cooldown', { cooldown: 6, scope: 'lane' }), true);
    assert.equal(api.take(source, 'entity once', { limit: 1, scope: 'entity' }), true);
    for (let i = 0; i < 30; i++) normal.step();
    normal.forceEnd('timeout');
    const normalResult = normal.result();
    const leaks = normalResult.perPlayer[leaker.playerId].leaked;
    assert.ok(leaks.length > 0, 'normal field has an actual leak to re-enter');
    const results = m.lastResults = new Map([[leaker.playerId, normalResult.perPlayer[leaker.playerId]],
      [helper.playerId, { perfect: true, leaked: [], killed: 0, unitsEnd: [] }]]);
    const plan = planUnite(m, results, { uses: normal._invasionDesign.roundUsage(), rounds: [lane] });
    const spec = buildBattleSpec(m._uniteOpts(plan, 45));
    const replay = createBattleFromSpec(spec, m.ds);
    replay.start();
    const next = replay.spawnEnemy(info.species, { sourcePlayerId: leaker.playerId, invasionBonds: info });
    const carry = replay._invasionDesign;
    assert.equal(carry.take(next, 'piece once', { limit: 1 }), false);
    assert.equal(carry.take(next, 'remaining cooldown', { cooldown: 6, scope: 'lane' }), false);
    assert.equal(carry.take(next, 'entity once', { limit: 1, scope: 'entity' }), true);
    assert.deepEqual(spec.flags.invasionRound, [lane]);
    const adjacent = replay.spawnEnemy(info.species, { sourcePlayerId: leaker.playerId, invasionBonds: { ...info, sourceUid: 8, gate: 'upper' } });
    assert.equal(carry.take(adjacent, 'piece once', { limit: 1 }), true);
    assert.equal(carry.take(adjacent, 'remaining cooldown', { cooldown: 6, scope: 'lane' }), true);
  } finally {
    m.dispose();
    removeDuel(duel);
  }
});

