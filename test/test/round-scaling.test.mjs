import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { createRoundScalingStore } from '../bridge/round-scaling.js';
import { startServer } from '../game_ops/server/index.js';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'sp-round-scaling-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, overrideFile: join(directory, 'round_scaling.local.json') };
}

test('saving one validated curve updates other readers and refuses stale or incomplete edits', t => {
  const { overrideFile } = fixture(t);
  const first = createRoundScalingStore({ overrideFile });
  const other = createRoundScalingStore({ overrideFile });
  const before = first.read();
  assert.deepEqual(other.read().curve['1'], { maxHp: 2.1, atk: 1.5, def: 0.8 });
  const curve = structuredClone(before.curve);
  curve['1'] = { maxHp: 3.25, atk: 0, def: 0.5 };
  const saved = first.save(curve, before.revision);
  assert.notEqual(saved.revision, before.revision);
  assert.deepEqual(other.read(), saved);
  assert.deepEqual(createRoundScalingStore({ overrideFile }).read(), saved);
  assert.equal(JSON.parse(readFileSync(overrideFile, 'utf8')).curve['1'].maxHp, 3.25);
  assert.throws(() => other.save(before.curve, before.revision), { code: 'ROUND_SCALING_CONFLICT' });
  const bad = { ...curve, '14': { maxHp: 0, atk: 2.1, def: 2.1 } };
  assert.throws(() => first.save(bad, saved.revision), { code: 'ROUND_SCALING_INVALID' });
  assert.throws(() => first.save({ '1': curve['1'] }, saved.revision), { code: 'ROUND_SCALING_INVALID' });
  assert.deepEqual(first.read(), saved);
  writeFileSync(overrideFile, 'null');
  assert.deepEqual(first.read(), saved);
  assert.deepEqual(createRoundScalingStore({ overrideFile }).read(), before);
});

test('the studio requires its edit key and persists a valid round change', async t => {
  const { directory, overrideFile } = fixture(t);
  const roundScaling = createRoundScalingStore({ overrideFile });
  const server = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(directory, 'plugins'), roundScaling });
  try {
    const address = new URL(server.studio.pageUrl(server.url, 'round-scaling.html'));
    assert.equal(address.pathname, '/studio/round-scaling.html');
    assert.equal(address.hash, '');
    const key = server.studio.balanceKey;
    assert.ok(key);
    const page = await fetch(address);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /回合数值/);

    const api = new URL('/studio/api/round-scaling', address);
    assert.equal((await fetch(api)).status, 403);
    const before = await (await fetch(api, { headers: { 'X-SP-Studio': key } })).json();
    const curve = { ...before.curve, '1': { maxHp: 3, atk: 2, def: 0.9 } };
    const put = (value, origin, revision = before.revision) => fetch(api, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-SP-Studio': value, Origin: origin },
      body: JSON.stringify({ revision, curve }),
    });
    assert.equal((await put('-', address.origin)).status, 403);
    assert.equal((await put(key, 'http://example.invalid')).status, 404);
    assert.deepEqual(roundScaling.read(), before);
    const response = await put(key, address.origin);
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.deepEqual(saved.curve['1'], curve['1']);
    assert.equal((await put(key, address.origin)).status, 409);
    assert.deepEqual(createRoundScalingStore({ overrideFile }).read(), saved);
  } finally {
    await server.close();
  }
});

test('an already-running invasion worker reads saves in prep and keeps the launched wave stable', { timeout: 15000 }, async t => {
  const { overrideFile } = fixture(t);
  const store = createRoundScalingStore({ overrideFile });
  const harness = new URL('../game/test/match/harness.js', import.meta.url).href;
  const data = new URL('../game/server/data.js', import.meta.url).href;
  const code = [
    'import assert from "node:assert/strict";',
    'import { parentPort } from "node:worker_threads";',
    'import { makeMatch, give, legalTileFor } from ' + JSON.stringify(harness) + ';',
    'import { getVersionData } from ' + JSON.stringify(data) + ';',
    'const version = "act3autochess@V3_1";',
    'const h = makeMatch({ mode: "solo", data: getVersionData(version), modeId: "mode_single_6" });',
    'h.autoHumans().start().runToPhase("PREP", 1);',
    'const m = h.m, p = m.order[0];',
    'p.board.clear(); p.hand.fill(null); p.temp.fill(null); p.recompute();',
    'const chessId = "chess_mon_enemy_10040_cnvbln";',
    'const piece = give(m, p, chessId, "board", legalTileFor(m, p, chessId));',
    'const inspect = seq => {',
    '  assert.equal(m.handle(p.playerId, { t: "g.unitStats", seq }).ok, true);',
    '  return h.lastTo(p.playerId, "m.unitStats").units.find(u => u.uid === piece.uid).maxHp;',
    '};',
    'parentPort.postMessage(inspect(1));',
    'parentPort.on("message", (step) => {',
    '  if (step === "start") {',
    '    const hp = inspect(2);',
    '    m.startCombat();',
    '    const spawned = m.fields[0].battle;',
    '    parentPort.postMessage({ hp, outgoing: m._monsterWavePayload(m._monsterLineup()).spawns[0].stats.maxHp, started: Boolean(spawned) });',
    '  } else {',
    '    parentPort.postMessage(m._monsterWavePayload(m._monsterLineup()).spawns[0].stats.maxHp);',
    '    m.dispose(); parentPort.close();',
    '  }',
    '});',
  ].join('\n');
  const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(code)), {
    env: { ...process.env, SP_ROUND_SCALING_OVERRIDE: overrideFile },
  });
  try {
    const message = async step => {
      const response = once(worker, 'message');
      if (step) worker.postMessage(step);
      const [value] = await response;
      return value;
    };
    assert.equal(await message(), 4200);
    const before = store.read();
    const curve = { ...before.curve, '1': { ...before.curve['1'], maxHp: 3 } };
    const saved = store.save(curve, before.revision);
    assert.deepEqual(await message('start'), { hp: 6000, outgoing: 6000, started: true });
    store.save({ ...curve, '1': { ...curve['1'], maxHp: 4 } }, saved.revision);
    assert.equal(await message('check'), 6000);
  } finally {
    await worker.terminate();
  }
});
