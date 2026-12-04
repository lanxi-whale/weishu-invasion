import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { computeServerBuild } from '../bridge/server-build.js';

test('the launcher distinguishes editor and bridge updates from live wave and balance data', t => {
  const root = mkdtempSync(join(tmpdir(), 'sp-start-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, content) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  write('start.js', 'entry');
  write('bridge/balance-lab.js', 'first');
  let previous = computeServerBuild(root);
  for (const file of ['bridge/balance-lab.js', 'game_ops/public/studio/js/balanceLab.js', 'game_ops/server/studio/index.js']) {
    write(file, 'changed implementation');
    const next = computeServerBuild(root);
    assert.notEqual(next, previous, file);
    previous = next;
  }
  write('package.json', JSON.stringify({ version: '2.1.0' }));
  const release = computeServerBuild(root);
  assert.notEqual(release, previous);
  write('package.json', JSON.stringify({ version: '2.1.1' }));
  previous = computeServerBuild(root);
  assert.notEqual(previous, release);
  write('bridge/wave.json', 'new wave');
  write('data/balance.local.json', 'saved settings');
  assert.equal(computeServerBuild(root), previous);
});
