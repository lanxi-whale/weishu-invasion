import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBalanceAdmin } from '../bridge/balance-admin.js';
import { createRoundScalingStore } from '../bridge/round-scaling.js';
import { createBalanceStore } from '../bridge/balance-store.js';
import { startServer } from '../game_ops/server/index.js';

test('the balance catalog and edits require the key, enforce the catalog and survive reopening', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-balance-admin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'balance.json');
  const balanceAdmin = createBalanceAdmin(createBalanceStore({ overrideFile: file }));
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'), balanceAdmin });
  try {
    const url = new URL('/studio/api/balance', srv.url);
    const headers = { 'X-SP-Studio': srv.studio.balanceKey, 'Content-Type': 'application/json' };
    const get = async () => (await fetch(url, { headers })).json();
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await fetch(url, { headers: { 'X-SP-Studio': 'invalid' } })).status, 403);
    assert.equal((await fetch(url, { method: 'HEAD' })).status, 403);
    const { catalog, revision } = await get();
    const { id } = catalog.operators.find(e => e.fields.some(f => f.key === 'maxHp'));
    const change = { revision, section: 'operators', id, changes: { maxHp: 5432 } };
    const put = (body, h = headers) => fetch(url, { method: 'PUT', headers: h, body: JSON.stringify(body) });
    assert.equal((await put(change, { ...headers, 'X-SP-Studio': 'wrong' })).status, 403);
    assert.equal((await put(change, { ...headers, Origin: 'http://example.invalid' })).status, 404);
    assert.equal((await put({ ...change, changes: { maxHp: 0 } })).status, 400);
    assert.equal((await put({ ...change, changes: { magicField: 2 } })).status, 400);
    assert.equal((await put({ ...change, changes: { maxHp: 2.3 } })).status, 400);
    const bond = catalog.invasionBonds.find(e => e.fields.some(f => f.key === 'threshold2'));
    assert.equal((await put({ revision, section: 'invasionBonds', id: bond.id, changes: { threshold2: 1 } })).status, 400);
    for (const section of ['operators', 'monsters', 'allianceBonds', 'invasionBonds']) assert.ok(catalog[section].length);
    const saved = await put(change);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).overrides.operators[id].maxHp, 5432);
    assert.equal((await put(change)).status, 409);
    assert.equal(createBalanceStore({ overrideFile: file }).read().overrides.operators[id].maxHp, 5432);
    assert.equal((await put({ ...change, revision: (await get()).revision, changes: { maxHp: null } })).status, 200);
    assert.deepEqual((await get()).overrides.operators, {});
  } finally { await srv.close(); }
});
test('the balance editor accepts only the key generated for the current server start', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-balance-key-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'),
    balanceAdmin: createBalanceAdmin(createBalanceStore({ overrideFile: join(dir, 'balance.json') })),
    roundScaling: createRoundScalingStore({ overrideFile: join(dir, 'rounds.json') }) };
  const first = await startServer(options);
  let previous;
  try {
    previous = first.studio.balanceKey;
    assert.ok(previous, 'the boot banner needs a balance login key');
  } finally { await first.close(); }

  const current = await startServer(options);
  try {
    const key = current.studio.balanceKey;
    assert.ok(/^[A-Za-z0-9_-]{22,64}$/.test(key) && key !== previous, 'each start gets a fresh login key');
    for (const [route, method] of [['balance', 'GET'], ['round-scaling', 'GET'], ['balance-lab/options', 'POST'],
      ['balance', 'PUT'], ['round-scaling', 'PUT'], ['balance-lab/create', 'POST'], ['balance-lab/step', 'POST'], ['balance-lab/close', 'POST']]) {
      const request = credential => fetch(new URL('/studio/api/' + route, current.url), { method, headers: { 'X-SP-Studio': credential } });
      assert.equal((await request(previous)).status, 403, 'expired key: ' + route);
      assert.equal((await request(current.studio.key)).status, 403, 'plugin key: ' + route);
      if (method === 'GET' || route.endsWith('options')) assert.equal((await request(key)).status, 200, route);
    }
  } finally { await current.close(); }
});

