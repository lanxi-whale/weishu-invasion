import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { findPortableArt } from '../bridge/portable-art.js';
import { computeServerBuild } from '../bridge/server-build.js';

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'sp-portable-art-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, '卫戍协议：侵略v1.2.0-本体', '4v4-Portable');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '1.2.0' }));
  return { base, root };
}

function install(folder, camp) {
  const dir = join(folder, camp);
  const atlas = '/assets/local/map/autochess/TX_autochessi_D.webp';
  const manifest = { groups: { 'map/autochess': { TX_autochessi_D: { path: atlas } } } };
  for (const [name, bytes] of [
    ['data/local-assets.json', JSON.stringify(manifest)],
    [`public${atlas}`, 'map'],
    ['public/assets/spine/op/example/front/example.skel', 'model'],
  ]) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  return dir;
}

test('unpacking the resource ZIP inside the game selects both camps and invalidates an already-running bare server', t => {
  const { root } = fixture(t);
  const bare = computeServerBuild(root);
  assert.equal(findPortableArt(root, 'game_ops'), null);
  const nested = join(root, '4v4-Portable');
  for (const camp of ['game_ops', 'game']) {
    const art = install(nested, camp);
    assert.equal(findPortableArt(root, camp), art);
  }
  assert.notEqual(computeServerBuild(root), bare);
  const canonical = install(root, 'game_ops');
  assert.equal(findPortableArt(root, 'game_ops'), canonical);
  assert.equal(findPortableArt(root, 'game'), join(nested, 'game'));
});

test('the default Windows ZIP folder works inside the body or as the matching sibling', t => {
  const { base, root } = fixture(t);
  const wrapper = '卫戍协议：侵略v1.2.0-素材';
  install(join(base, '卫戍协议：侵略v1.1.0-素材', '4v4-Portable'), 'game');
  assert.equal(findPortableArt(root, 'game'), null);
  const sibling = install(join(base, wrapper, '4v4-Portable'), 'game');
  assert.equal(findPortableArt(root, 'game'), sibling);
  const inner = install(join(root, wrapper, '4v4-Portable'), 'game');
  mkdirSync(join(root, 'game', 'data'), { recursive: true });
  writeFileSync(join(root, 'game', 'data', 'local-assets.json'), '{"groups":{}}');
  assert.equal(findPortableArt(root, 'game'), inner);
});

test('a version upgrade reads the previous compatible art ZIP and prefers the current one', t => {
  const { base, root } = fixture(t);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '2.1.0', compatibleAssetVersions: ['1.2.0'] }));
  const unrelated = join(base, '卫戍协议：侵略v2.0.0-素材', '4v4-Portable');
  const previous = join(base, '卫戍协议：侵略v1.2.0-素材', '4v4-Portable');
  const current = join(base, '卫戍协议：侵略v2.1.0-素材', '4v4-Portable');
  install(unrelated, 'game_ops');
  assert.equal(findPortableArt(root, 'game_ops'), null);
  for (const camp of ['game_ops', 'game']) {
    const previousArt = install(previous, camp);
    assert.equal(findPortableArt(root, camp), previousArt);
    const currentArt = install(current, camp);
    assert.equal(findPortableArt(root, camp), currentArt);
  }
});

for (const camp of ['game_ops', 'game']) {
  test(`${camp} reads the nested pack before and after indexing and serves game data from the body`, async t => {
    const { root } = fixture(t);
    const nested = install(join(root, '4v4-Portable'), camp);
    const body = join(root, camp);
    for (const dir of ['public', 'data', 'shared']) mkdirSync(join(body, dir), { recursive: true });
    mkdirSync(join(nested, 'public/assets/audio/bgm'), { recursive: true });
    writeFileSync(join(nested, 'public/assets/audio/bgm/sample.mp3'), 'audio');
    writeFileSync(join(nested, 'data/local-fx.json'), '{"groups":{"fx":{}}}');
    writeFileSync(join(nested, 'public/index.html'), 'art directory');
    writeFileSync(join(body, 'public/index.html'), 'game body');
    writeFileSync(join(body, 'data/assets.json'), '{"version":1,"chars":{}}');
    const { startServer } = await import(`../${camp}/server/index.js`);
    for (const indexed of [false, true]) {
      const srv = await startServer({
        port: 0, host: '127.0.0.1', quiet: true, studio: false,
        publicDir: join(body, 'public'), dataDir: join(body, 'data'), sharedDir: join(body, 'shared'),
        artRoot: findPortableArt(root, camp), assetIndex: indexed ? { delayMs: 0, cacheFile: null } : false,
      });
      try {
        await srv.assetIndex?.whenReady();
        const get = async url => {
          const response = await fetch(`http://127.0.0.1:${srv.port}${url}`);
          assert.equal(response.status, 200, url);
          return response.text();
        };
        const art = JSON.parse(await get('/data/local-assets.json'));
        const mapUrl = art.groups['map/autochess'].TX_autochessi_D.path;
        assert.equal(mapUrl.includes('/~'), indexed);
        assert.equal(await get(mapUrl), 'map');
        assert.equal(await get('/assets/spine/op/example/front/example.skel'), 'model');
        assert.equal(await get('/media/bgm/sample'), 'audio');
        assert.deepEqual(JSON.parse(await get('/data/local-fx.json')).groups, { fx: {} });
        assert.equal(JSON.parse(await get('/data/assets.json')).version, 1);
        assert.equal(await get('/index.html'), 'game body');
      } finally {
        await srv.close();
      }
    }
  });
}
