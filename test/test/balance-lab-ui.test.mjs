import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from '../game_ops/server/index.js';
import { createBalanceAdmin } from '../bridge/balance-admin.js';
import { createBalanceStore } from '../bridge/balance-store.js';
import { createRoundScalingStore } from '../bridge/round-scaling.js';

const chrome = process.env.CHROME_PATH || '';

test('map right-click removes the targeted piece and the operator equipment slots survive moves and battle', {
  skip: !(process.env.SP_E2E === '1' && existsSync(chrome)), timeout: 90000,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-lab-equipment-ui-'));
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const balance = createBalanceStore({ overrideFile: join(dir, 'balance.json') });
  server = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'),
    balanceAdmin: createBalanceAdmin(balance), roundScaling: createRoundScalingStore({ overrideFile: join(dir, 'rounds.json') }) });
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  browser = await puppeteer.launch({ executablePath: chrome, headless: true,
    args: ['--no-first-run', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 1360, height: 900 });
  await page.goto(server.url + '/studio/round-scaling.html');
  await page.waitForFunction(() => document.querySelector('#login').matches(':modal'));
  await page.type('#studio-key', server.studio.balanceKey);
  await page.click('#key-form button');
  await page.click('[data-section="lab"]');
  const preview = async action => {
    const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/balance-lab/create') && r.ok()), action()]);
    await page.waitForSelector('.lab-inspected [data-hp]');
    return res.json();
  };
  const place = (row, col) => preview(async () => {
    const sel = '[data-tile="' + row + ',' + col + '"][data-placeable="true"]';
    await page.waitForSelector(sel);
    await page.click(sel);
    await page.waitForSelector('.fwheel:focus');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
  });
  await page.waitForSelector('#lab-unit');
  await page.select('#lab-unit', 'chess_char_1_01_a');
  await page.select('#lab-skill', '1');
  await place(9, 3);
  const key = () => page.$eval('#lab-inspect', el => el.value);
  const marker = key => '.lab-marker[data-unit="' + key + '"]';
  const first = await key();
  const plain = await place(10, 4);
  const second = await key();
  await page.click(marker(first), { button: 'right' });
  assert.equal(await page.$(marker(first)), null, 'right-click removes the operator under the pointer');
  assert.equal(await key(), second, 'the inspected operator stays selected');
  const menus = 'select[data-equipment-slot]';
  await page.waitForSelector('.lab-inspected [data-hp]');
  assert.equal((await page.$$(menus)).length, 2);
  const equip = (slot, id) => preview(() => page.select('select[data-equipment-slot="' + slot + '"]', id));
  const slots = () => page.$$eval(menus, els => els.map(e => e.value));
  const hammer = 'chess_item_1_01_e_a', shield = 'chess_item_1_02_e_b';
  await equip(1, hammer);
  const armed = await equip(2, shield);
  assert.deepEqual(armed.units[0].items, [hammer, shield]);
  assert.ok(armed.units[0].final.atk > plain.units[1].final.atk);
  assert.ok(await page.$eval('.lab-effects', el => el.textContent.includes('维式重锤')));
  const cleared = await equip(1, '');
  assert.deepEqual(await slots(), ['', shield]);
  assert.deepEqual(cleared.units[0].items, [shield]);
  const replaced = await equip(2, hammer);
  assert.deepEqual(replaced.units[0].items, [hammer]);
  await page.click('#lab-move');
  const moved = await place(11, 4);
  assert.deepEqual([await key(), moved.units[0].model.skillIndex, moved.units[0].items], [second, 1, [hammer]]);
  await page.click('#lab-next-map');
  await page.waitForSelector('.lab-board[data-board-side="monster"] .lab-cell');
  await place(16, 8);
  const mon = await key();
  await place(13, 8);
  assert.equal((await page.$$(menus)).length, 0);
  await page.click(marker(mon), { button: 'right' });
  assert.equal(await page.$(marker(mon)), null);
  await page.waitForSelector('#lab-start:enabled');
  await page.click('#lab-start');
  await page.waitForSelector('.lab-board[data-scene="battle"] ' + marker(second));
  await page.click('#lab-pause');
  await page.click(marker(second), { button: 'right' });
  assert.ok(await page.$(marker(second)), 'a paused battle keeps its units');
  assert.equal((await page.$$(menus)).length, 0);
  assert.ok(await page.$eval('.lab-equipment', el => el.textContent.includes('维式重锤')));
  await preview(() => page.click('#lab-reset'));
  assert.deepEqual(await slots(), ['', hammer]);
  assert.deepEqual(errors, []);
});

test('a monster model that finishes loading during pause replaces its portrait at the same battle time', {
  skip: !(process.env.SP_E2E === '1' && existsSync(chrome)), timeout: 60000,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-lab-paused-model-'));
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  server = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'),
    balanceAdmin: createBalanceAdmin(createBalanceStore({ overrideFile: join(dir, 'balance.json') })),
    roundScaling: createRoundScalingStore({ overrideFile: join(dir, 'rounds.json') }) });
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  browser = await puppeteer.launch({ executablePath: chrome, headless: true,
    args: ['--no-first-run', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1360, height: 900 });
  await page.goto(server.url + '/studio/round-scaling.html');
  await page.waitForFunction(() => document.querySelector('#login').matches(':modal'));
  await page.type('#studio-key', server.studio.balanceKey);
  await page.click('#key-form button');
  await page.click('[data-section="lab"]');
  const id = 'enemy_1267_nhpbr';
  // Defer delivery of the real parsed skeleton to its battle view until after Pause.
  await page.evaluate(async id => {
    const [{ UnitView }, { assets }] = await Promise.all([import('/js/render/units.js'), import('/js/assets.js')]);
    const acquire = UnitView.prototype._acquireSpine;
    const released = new Promise(resolve => { window.releaseMonsterModel = resolve; });
    UnitView.prototype._acquireSpine = function (...args) {
      if (!this.isEnemy || this.info.spine !== id) return acquire.apply(this, args);
      window.pausedMonster = this;
      const load = assets.spine.acquire;
      assets.spine.acquire = (...params) => Promise.all([load(...params), released]).then(([model]) => model);
      try { return acquire.apply(this, args); } finally { assets.spine.acquire = load; }
    };
  }, id);
  const place = async (row, col) => {
    const sel = '[data-tile="' + row + ',' + col + '"][data-placeable="true"]';
    await page.waitForSelector(sel, { visible: true });
    const preview = page.waitForResponse(r => r.url().endsWith('/balance-lab/create') && r.ok());
    await page.click(sel);
    await page.waitForSelector('.fwheel:focus');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await preview;
  };
  await page.waitForSelector('#lab-unit');
  await place(9, 4);
  await page.click('#lab-next-map');
  await page.waitForSelector('.lab-board[data-board-side="monster"] .lab-cell');
  await page.select('#lab-unit', 'chess_mon_' + id);
  await place(13, 8);
  await page.click('#lab-start');
  await page.waitForFunction(() => window.pausedMonster?.placed && window.pausedMonster.fallback.visible);
  await page.click('#lab-pause');
  const tick = () => page.$eval('#lab-time', el => el.dataset.tick);
  const before = await tick();
  await page.evaluate(() => window.releaseMonsterModel());
  await page.waitForFunction(() => window.pausedMonster.spineReady);
  const drawn = await page.waitForFunction(() => {
    const unit = window.pausedMonster;
    return !unit.fallback.visible && unit.actor?.spine.worldAlpha > 0;
  }, { timeout: 2500, polling: 80 }).then(() => true, () => false);
  assert.ok(drawn, 'paused battlefield should repaint the loaded monster without advancing combat');
  assert.equal(await tick(), before);
});

// Capture the composited WebGL frame. readPixels outside the render callback is unreliable when
// preserveDrawingBuffer is false. Exclude the HTML hit targets so a blank canvas cannot pass.
async function scenePixels(canvas) {
  await canvas.evaluate(el => {
    el.closest('.lab-board').style.visibility = 'hidden';
    el.style.visibility = 'visible';
  });
  try {
    const png = await canvas.screenshot({ encoding: 'base64' });
    return await canvas.evaluate(async (_, encoded) => {
      const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { resizeWidth: 32, resizeHeight: 24 });
      const ctx = new OffscreenCanvas(32, 24).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const rgba = ctx.getImageData(0, 0, 32, 24).data;
      return Array.from({ length: 32 * 24 }, (_, i) => (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]);
    }, png);
  } finally {
    await canvas.evaluate(el => { el.closest('.lab-board').style.visibility = ''; el.style.visibility = ''; });
  }
}

test('the authenticated editor renders the official battlefields, deploys both camps and inspects a paused fight', {
  skip: !(process.env.SP_E2E === '1' && existsSync(chrome)), timeout: 180000,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-balance-lab-ui-'));
  let srv, browser;
  t.after(async () => {
    await browser?.close();
    await srv?.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const store = createBalanceStore({ overrideFile: join(dir, 'balance.json') });
  const scaling = createRoundScalingStore({ overrideFile: join(dir, 'rounds.json') });
  const operator = 'chess_char_1_02_a', monster = 'chess_mon_enemy_1195_sfyin';
  const rangedMonster = 'chess_mon_enemy_10084_hlegle';
  store.save({ operators: { char_127_estell: { maxHp: 2345 } },
    monsters: { [monster]: { maxHp: 10000 }, [rangedMonster]: { rangeRadius: 3.75 } } }, store.read().revision);
  const curve = structuredClone(scaling.read().curve);
  curve[14] = { maxHp: 2, atk: 0.5, def: 1 };
  scaling.save(curve, scaling.read().revision);
  srv = await startServer({
    host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'),
    balanceAdmin: createBalanceAdmin(store), roundScaling: scaling,
  });
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  browser = await puppeteer.launch({ executablePath: chrome, headless: true,
    args: ['--no-first-run', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', { urls: ['*char_127_estell_2.png'] });
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1360, height: 900 });
  const errors = [], calls = [];
  const sceneAssets = new Set();
  page.on('response', res => {
    // Indexed and freshly extracted installations use the same assets with different URL prefixes.
    const path = new URL(res.url()).pathname.replace(/^\/assets\/~[0-9a-f]{16}\//, '/assets/');
    if (res.ok() && path.startsWith('/assets/local/scene/')) sceneAssets.add(path);
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => {
    const action = new URL(req.url()).pathname.match(/\/studio\/api\/balance-lab\/(\w+)$/)?.[1];
    if (action) calls.push({ action, body: JSON.parse(req.postData() || '{}') });
  });
  const response = action => page.waitForResponse(r => r.url().endsWith('/balance-lab/' + action) && r.ok());
  const closeAfter = async change => {
    const closed = response('close');
    await change();
    await closed;
  };
  const tick = () => page.$eval('#lab-time', el => Number(el.dataset.tick));
  const selection = () => page.$eval('#lab-inspect', el => el.value);
  const face = async direction => {
    await page.waitForSelector('.fwheel:focus');
    await page.keyboard.press('Arrow' + direction);
    await page.waitForSelector('.fwheel.is-' + direction.toLowerCase());
    await page.keyboard.press('Enter');
  };
  const place = async (row, col, direction = 'Right') => {
    const snapshot = response('create');
    await page.click('[data-tile="' + row + ',' + col + '"][data-placeable="true"]');
    await face(direction);
    const frame = await (await snapshot).json();
    await page.waitForSelector('.lab-inspected [data-hp]');
    return frame;
  };
  await page.goto(srv.url + '/studio/round-scaling.html');
  await page.waitForFunction(() => document.querySelector('#login').matches(':modal'));
  assert.equal(calls.length, 0);
  await page.type('#studio-key', srv.studio.balanceKey);
  await page.click('#key-form button');
  await page.waitForSelector('#editor:not([hidden])');
  assert.ok(await page.$('[data-section="lab"]'), 'the logged-in editor opens the numerical test field');
  // The launcher used to reuse an old backend while serving the latest Studio files.
  await page.evaluate(() => {
    const request = window.fetch;
    window.fetch = async (...args) => {
      const result = await request(...args);
      if (!result.url.endsWith('/studio/api/balance-lab/options')) return result;
      window.fetch = request;
      const legacy = await result.json();
      delete legacy.monsterMap;
      return Response.json(legacy);
    };
  });
  await page.click('[data-section="lab"]');
  await page.waitForFunction(() => document.querySelector('.lab-loading')?.textContent.includes('重新启动'));
  assert.equal(await page.$('#lab-next-map'), null);
  await page.click('.lab-loading button');
  await page.waitForSelector('#lab-map');
  const maps = await page.$$eval('#lab-map option', opts => opts.map(o => o.value));
  assert.equal(maps.length, 10);
  assert.equal(new Set(maps).size, maps.length);
  assert.equal(await page.$$eval('#lab-round option', o => o.length), 14);
  assert.equal(await page.$eval('#lab-start', b => b.disabled), true);
  const matrix = () => page.$$eval('.lab-cell', cells => cells.map(c => c.dataset.tile + '/' + c.dataset.terrain));
  const ready = async id => {
    const canvas = await page.waitForSelector('.lab-board[data-map="' + id + '"][data-scene="ready"] canvas', { visible: true, timeout: 30000 });
    assert.ok(await canvas.evaluate(el => {
      const gl = el.getContext('webgl2');
      return gl && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0;
    }), id + ' has a live WebGL framebuffer');
    for (const file of ['scene.json', 'scene.bin', 'lm0.webp']) {
      assert.ok(sceneAssets.has('/assets/local/scene/' + id + '/' + file), id + ' loads ' + file);
    }
    return canvas;
  };
  const pixels = await scenePixels(await ready(maps[0]));
  assert.ok(new Set(pixels).size > 32, 'the official scene draws visible textured surfaces');
  assert.ok([...sceneAssets].some(path => path.includes('/scene/tex/') && path.endsWith('.webp')));
  const firstMap = await matrix();
  let different = false;
  for (const id of maps.slice(1)) {
    await page.select('#lab-map', id);
    const canvas = await ready(id);
    if (id === maps[1]) {
      const next = await scenePixels(canvas);
      assert.ok(new Set(next).size > 32);
      assert.ok(next.filter((pixel, i) => pixel !== pixels[i]).length > pixels.length / 4, 'switching maps changes the rendered scene');
    }
    if (JSON.stringify(await matrix()) !== JSON.stringify(firstMap)) different = true;
  }
  assert.ok(different, 'switching to another real arena changes the board');
  await page.select('#lab-map', 'act3autochess_m09');
  await ready('act3autochess_m09');
  await page.select('#lab-unit', 'chess_char_1_09_a'); // 卡达 on the reported map
  const cardTile = await page.$eval('[data-placeable="true"]', el => el.dataset.tile.split(',').map(Number));
  const cardPreview = await place(...cardTile);
  assert.equal(cardPreview.units[0].name, '卡达');
  await page.click('#lab-next-map');
  await page.waitForSelector('.lab-board[data-board-side="monster"] .lab-cell');
  await page.click('#lab-prev-map');
  await ready('act3autochess_m09');
  await page.click('[data-camp="monster"]');
  await page.waitForSelector('.lab-board[data-board-side="monster"] .lab-cell');
  await page.click('[data-camp="operator"]');
  await ready('act3autochess_m09');
  assert.equal(await page.$$eval('.lab-marker[data-side="operator"]', nodes => nodes.length), 1);
  await closeAfter(() => page.click('#lab-remove'));
  const committed = () => calls.filter(c => c.action === 'create').length;
  const beforeDrag = committed();
  await page.select('#lab-map', 'act3autochess_m01');
  await ready('act3autochess_m01');
  await page.select('#lab-round', '14');
  await page.type('#lab-search', '艾丝');
  await page.select('#lab-unit', operator);
  assert.equal(await page.$eval('#lab-unit', el => el.value), operator);
  const center = async selector => page.$eval(selector, el => {
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  // Use real touch events to pick up the reserve card, cross the board and release it on a legal tile.
  await page.$eval('.lab-reserve-card', el => el.scrollIntoView({ block: 'start' }));
  const cardPoint = await center('.lab-reserve-card'), targetPoint = await center('[data-tile="12,7"]');
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [cardPoint] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [targetPoint] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await page.waitForSelector('.fwheel:focus');
  for (const [key, tile] of [['Up', '13,7'], ['Down', '11,7'], ['Left', '12,6'], ['Right', '12,8']]) {
    await page.keyboard.press('Arrow' + key);
    // At the edge of the field the projected range is clipped to visible tiles.
    if (await page.$('[data-tile="' + tile + '"]')) await page.waitForSelector('[data-range-tile="' + tile + '"]');
  }
  await page.keyboard.press('Escape');
  assert.equal(committed(), beforeDrag, 'cancel keeps the roster empty');
  const first = await place(12, 7);
  const regular = first.units.find(u => u.side === 'operator' && u.inputIndex === 0);
  assert.deepEqual([regular.row, regular.col], [12, 7], 'clicking the projected tile deploys at its simulation position');
  assert.ok(await page.$eval('.lab-marker[data-side="operator"]', el => {
    const tile = document.querySelector('[data-tile="12,7"]');
    const cell = tile.getBoundingClientRect(), unit = el.getBoundingClientRect();
    const dx = Math.abs(unit.left + unit.width / 2 - cell.left - cell.width / 2);
    const dy = Math.abs(unit.top + unit.height / 2 - cell.top - cell.height / 2);
    return getComputedStyle(tile).clipPath.startsWith('polygon(') && dx < cell.width / 4 && dy < cell.height / 4;
  }), 'the marker is centered on the projected tile face');
  assert.equal(regular.base.maxHp, 2345);
  assert.equal(await page.$eval('.lab-stats [data-stat="maxHp"] [data-base]', e => e.textContent), '2345');
  assert.equal(await page.$eval('#lab-start', b => b.disabled), true, 'one side is still empty');
  const keyBeforeMove = await selection();
  await page.click('#lab-rotate');
  await page.waitForSelector('.fwheel:focus');
  const wheel = await page.$eval('.fwheel__dia', el => {
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, d: b.width * .35 };
  });
  const turned = response('create');
  await page.mouse.move(wheel.x, wheel.y);
  await page.mouse.down();
  await page.mouse.move(wheel.x, wheel.y - wheel.d, { steps: 6 });
  await page.mouse.up();
  assert.equal((await (await turned).json()).units[0].dir, 'UP');
  await page.waitForSelector('.lab-marker[data-unit="' + keyBeforeMove + '"]');
  await page.click('#lab-move');
  const relocated = await place(11, 7, 'Down');
  assert.equal(await selection(), keyBeforeMove);
  assert.deepEqual(relocated.units.map(u => [u.row, u.col, u.dir]), [[11, 7, 'DOWN']]);
  const origin = await center('.lab-marker[data-unit="' + keyBeforeMove + '"]'), dest = await center('[data-tile="12,7"]');
  await page.mouse.move(origin.x, origin.y);
  await page.mouse.down();
  await page.mouse.move(dest.x, dest.y, { steps: 8 });
  await page.mouse.up();
  const restored = response('create');
  await face('Right');
  assert.deepEqual((await (await restored).json()).units.map(u => [u.row, u.col]), [[12, 7]]);
  await page.select('#lab-form', 'advanced');
  const duplicate = await place(9, 8, 'Left');
  assert.equal(duplicate.units.find(u => u.side === 'operator' && u.inputIndex === 1).dir, 'LEFT');
  await page.waitForFunction(() => {
    const picture = document.querySelector('.lab-identity .lab-portrait');
    return picture?.textContent.trim() === '艾丝' && (!picture.querySelector('img') || picture.querySelector('img').hidden);
  });
  const secondKey = await selection();
  await page.click('.lab-marker[data-side="operator"]:not([data-advanced])');
  const firstKey = await selection();
  assert.notEqual(firstKey, secondKey, 'two copies open separate inspectors');
  const board = side => page.waitForSelector('.lab-board[data-board-side="' + side + '"] .lab-cell');
  const markerKeys = side => page.$$eval('.lab-marker[data-side="' + side + '"]', els => els.map(el => el.dataset.unit).sort());
  assert.equal(await page.$eval('#lab-speed', el => el.value), '2');
  await page.click('#lab-next-map');
  await board('monster');
  assert.equal(await page.$eval('.lab-board', el => el.dataset.map), 'invasion-pen');
  assert.deepEqual(await markerKeys('operator'), []);
  assert.ok(await page.$('[data-tile="16,7"]:disabled'));
  assert.ok(await page.$('[data-tile="13,7"]:disabled'));
  await page.click('#lab-prev-map');
  await board('operator');
  assert.deepEqual(await markerKeys('operator'), [firstKey, secondKey].sort());
  await page.click('[data-camp="monster"]');
  await board('monster');
  await page.select('#lab-unit', rangedMonster);
  const editsBeforeDrop = calls.filter(c => c.action === 'create').length;
  await page.click('[data-tile="13,8"]');
  await page.waitForSelector('.fwheel:focus');
  await page.keyboard.press('ArrowDown');
  await page.waitForSelector('.lab-attack-area[data-range-mode="radius"] [data-radius="3.75"]');
  await page.click('#lab-prev-map');
  await board('operator');
  await page.click('#lab-next-map');
  await board('monster');
  assert.equal(calls.filter(c => c.action === 'create').length, editsBeforeDrop, 'leaving the wheel cancels the pending monster');
  assert.deepEqual(await markerKeys('monster'), []);
  await page.select('#lab-unit', rangedMonster);
  const rangePreview = await place(13, 8, 'Down');
  assert.equal(rangePreview.monsterPreviews[0].dir, 'DOWN');
  assert.equal(calls.filter(c => c.action === 'create').at(-1).body.monsters[0].dir, 'DOWN');
  const erase = response('create');
  await page.click('#lab-remove');
  await erase;
  await page.select('#lab-unit', monster);
  await page.select('#lab-form', 'normal');
  const normalMonster = await place(16, 8, 'Left');
  await page.waitForSelector('#lab-start:enabled');
  const monsterKey = await selection();
  const original = normalMonster.monsterPreviews[0];
  assert.equal(original.base.maxHp, 10000);
  assert.equal(await page.$eval('.lab-stats [data-stat="maxHp"] [data-final]', el => Number(el.title)), original.final.maxHp);
  assert.ok(original.final.maxHp > original.base.maxHp);
  const effect = original.effects.find(e => e.changes.maxHp > 0 && e.changes.atk < 0);
  assert.ok(effect?.label);
  const cardText = await page.$eval('[data-change="maxHp"]', el => el.closest('li').textContent);
  assert.ok(cardText.includes(effect.label));
  assert.match(cardText, /\+\d/);
  assert.match(cardText, /-\d/);
  assert.ok((await page.$eval('[data-hp]', el => el.textContent)).includes(String(original.hp)));
  // Two equally distant placements reach the upper gate together; the advanced member uses the lower gate later.
  await place(15, 7, 'Up');
  const otherKey = await selection();
  await page.select('#lab-form', 'advanced');
  let setup = await place(13, 9, 'Down');
  const advancedMonster = await selection();
  const penKeys = [monsterKey, otherKey, advancedMonster].sort();
  assert.deepEqual(await markerKeys('monster'), penKeys);
  assert.deepEqual(setup.units.filter(u => u.side === 'monster'), []);
  assert.ok(setup.monsterPreviews[2].advanced);
  const swapFrom = async (source, target) => {
    await page.select('#lab-inspect', source);
    await page.click('#lab-move');
    await page.click('.lab-marker[data-unit="' + target + '"]');
    await page.waitForSelector('.fwheel:focus');
  };
  const createsBeforeSwap = calls.filter(c => c.action === 'create').length;
  await swapFrom(monsterKey, advancedMonster);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  assert.equal(calls.filter(c => c.action === 'create').length, createsBeforeSwap);
  const positions = frame => frame.monsterPreviews.map(u => [u.row, u.col, u.dir, u.advanced]);
  const swapped = response('create');
  await swapFrom(monsterKey, advancedMonster);
  await face('Right');
  assert.deepEqual(positions(await (await swapped).json()), [[13,9,'RIGHT',false], [15,7,'UP',false], [16,8,'DOWN',true]]);
  const restoredFormation = response('create');
  await swapFrom(monsterKey, advancedMonster);
  await face('Left');
  setup = await (await restoredFormation).json();
  assert.deepEqual(positions(setup), [[16,8,'LEFT',false], [15,7,'UP',false], [13,9,'DOWN',true]]);
  const plan = [...setup.spawnPlan].sort((a, b) => a.inputIndex - b.inputIndex);
  assert.deepEqual(plan.map(p => [p.batch, p.count, p.start]), [[1, 2, [12,10]], [1, 2, [12,10]], [2, 3, [9,10]]]);
  assert.equal(plan[0].time, 2.4);
  assert.equal(plan[0].interval, 1.5);
  assert.equal(plan[1].time, plan[0].time);
  assert.ok(plan[2].time > plan[0].time);
  await page.click('#lab-prev-map');
  await board('operator');
  assert.deepEqual(await markerKeys('monster'), []);
  for (const id of ['act3autochess_m03', maps[0]]) {
    const created = response('create');
    await page.select('#lab-map', id);
    setup = await (await created).json();
    await ready(id);
    assert.deepEqual([...setup.spawnPlan].sort((a, b) => a.inputIndex - b.inputIndex), plan);
  }
  await page.click('#lab-next-map');
  await board('monster');
  assert.deepEqual(await markerKeys('monster'), penKeys);
  await page.select('#lab-inspect', advancedMonster);
  assert.ok(await page.$eval('.lab-identity', el => el.textContent.includes('进阶')));
  await page.click('#lab-prev-map');
  await board('operator');
  await page.select('#lab-inspect', firstKey);
  // Hold a real server response across Pause. An outstanding step must never repaint a paused view.
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/studio/api/balance-lab/step', requestStage: 'Response' }] });
  const held = new Promise(resolve => cdp.once('Fetch.requestPaused', resolve));
  const creates = calls.filter(c => c.action === 'create').length;
  await page.click('#lab-start');
  const frame = await held;
  await page.click('#lab-pause');
  const frozen = await tick();
  const hp = await page.$eval('[data-hp]', e => e.textContent);
  await cdp.send('Fetch.continueRequest', { requestId: frame.requestId });
  await cdp.send('Fetch.disable');
  await delay(350);
  assert.equal(await tick(), frozen);
  assert.equal(await page.$eval('[data-hp]', e => e.textContent), hp);
  assert.equal(calls.filter(c => c.action === 'step').length, 1);
  assert.equal(await selection(), firstKey);
  assert.equal(frame.request.method, 'POST');
  assert.equal(calls.find(c => c.action === 'step').body.ticks, 6);
  await page.select('#lab-speed', '1');
  await delay(220);
  assert.equal(await tick(), frozen, 'changing speed during pause keeps the displayed tick frozen');
  const nextStep = page.waitForRequest(r => r.url().endsWith('/balance-lab/step'));
  await page.click('#lab-start');
  const { fromTick, sessionId, ticks } = JSON.parse((await nextStep).postData());
  assert.equal(ticks, 3);
  assert.equal(fromTick, 6);
  assert.equal(sessionId, setup.sessionId);
  assert.equal(calls.filter(c => c.action === 'create').length, creates, 'continuation uses the paused simulation');
  await page.select('#lab-speed', '2');
  const waveFrame = async predicate => {
    const r = await page.waitForResponse(async r => r.url().endsWith('/balance-lab/step') && r.ok() && predicate(await r.json()), { timeout: 20000 });
    return r.json();
  };
  const firstArrival = await waveFrame(f => f.units.some(u => u.side === 'monster'));
  const firstWave = firstArrival.units.filter(u => u.side === 'monster');
  assert.ok(firstArrival.time >= plan[0].time && firstArrival.time <= plan[0].time + .21);
  assert.deepEqual(firstWave.map(u => u.inputIndex).sort(), [0, 1]);
  assert.ok(firstWave.every(u => Math.round(u.row) === 12 && Math.round(u.col) === 10));
  await page.waitForFunction(() => document.querySelectorAll('.lab-marker[data-side="monster"]').length >= 2);
  await page.click('#lab-pause');
  assert.equal(await page.$('.lab-stack'), null);
  const liveKeys = await markerKeys('monster');
  assert.equal(new Set(liveKeys).size, liveKeys.length, 'each overlapping spawn has its own inspectable identity');
  for (const key of liveKeys) {
    await page.select('#lab-inspect', key);
    assert.equal(await page.$eval('.lab-inspected', el => el.dataset.inspecting), key);
    assert.ok(await page.$('[data-hp]'));
  }
  await page.click('#lab-next-map');
  await board('monster');
  const frozenSeconds = (await tick()) / 30;
  const formationKeys = [monsterKey, otherKey, advancedMonster];
  assert.deepEqual(await markerKeys('monster'), plan.filter(p => p.entryTime > frozenSeconds)
    .map(p => formationKeys[p.inputIndex]).sort());
  assert.deepEqual(await page.$$eval('#lab-inspect option', opts => opts.map(o => o.value).sort()), penKeys);
  assert.equal(await page.$('[data-placeable="true"]'), null, 'viewing the pen in a paused fight is read-only');
  await page.click('#lab-prev-map');
  await board('operator');
  const lower = waveFrame(f => f.units.some(u => u.side === 'monster' && u.inputIndex === 2));
  await page.click('#lab-start');
  const later = await lower;
  const entrant = later.units.find(u => u.side === 'monster' && u.inputIndex === 2);
  assert.ok(later.time >= plan[2].time && later.time <= plan[2].time + .21);
  assert.ok(Math.abs(entrant.row - 9) < .5 && Math.abs(entrant.col - 10) < .5);
  assert.ok(later.units.some(u => firstWave.some(old => old.id === u.id) && Math.hypot(u.row - 12, u.col - 10) > .5),
    'the first members leave their gate along the defensive route');
  await page.click('#lab-pause');
  await page.click('.lab-marker[data-unit="' + firstKey + '"]');
  assert.equal(await selection(), firstKey);
  const reset = response('create');
  await closeAfter(() => page.click('#lab-reset'));
  await reset;
  await page.waitForSelector('#lab-start:enabled');
  assert.equal(await tick(), 0);
  await board('operator');
  assert.deepEqual(await markerKeys('operator'), [firstKey, secondKey].sort());
  assert.deepEqual(await markerKeys('monster'), []);
  await page.setViewport({ width: 375, height: 740 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.click('.lab-marker[data-unit="' + secondKey + '"]');
  assert.equal(await selection(), secondKey);
  const removed = response('create');
  await page.click('#lab-remove');
  await removed;
  await page.waitForSelector('#lab-start:enabled');
  assert.equal(await page.$('.lab-marker[data-unit="' + secondKey + '"]'), null);

  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/studio/api/balance-lab/step', requestStage: 'Response' }] });
  const changing = new Promise(resolve => cdp.once('Fetch.requestPaused', resolve));
  await page.click('#lab-start');
  const oldStep = await changing;
  await closeAfter(() => page.select('#lab-map', maps[1]));
  await cdp.send('Fetch.continueRequest', { requestId: oldStep.requestId });
  await cdp.send('Fetch.disable');
  await page.waitForSelector('[data-phase="setup"]');
  await delay(230);
  assert.equal(await tick(), 0, 'a late step cannot move the replacement map');
  assert.equal(await page.$eval('#lab-map', el => el.value), maps[1]);
  await closeAfter(() => page.click('[data-section="rounds"]'));
  assert.equal(await page.$('#lab-map'), null);
  await page.click('[data-section="lab"]');
  await page.waitForSelector('#lab-map');
  await ready(maps[0]);
  assert.equal(await page.$('.lab-marker'), null);
  await page.setViewport({ width: 1360, height: 900 });
  await exerciseSkillAndMedia(page, { place, response });
  await closeAfter(() => page.click('[data-section="rounds"]'));
  await page.click('[data-section="lab"]');
  await ready(maps[0]);
  // This session already exists on the server, but the user logs out before its id reaches the mount.
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/studio/api/balance-lab/create', requestStage: 'Response' }] });
  const leaving = new Promise(resolve => cdp.once('Fetch.requestPaused', resolve));
  await page.click('[data-tile="12,7"][data-placeable="true"]');
  await face('Right');
  const late = await leaving;
  await page.click('#logout');
  await page.waitForFunction(() => document.querySelector('#login').matches(':modal') && document.querySelector('#editor').hidden);
  await closeAfter(() => cdp.send('Fetch.continueRequest', { requestId: late.requestId }));
  await cdp.send('Fetch.disable');
  assert.equal(await page.$('#lab-map'), null);
  assert.deepEqual(errors, []);
});

async function exerciseSkillAndMedia(page, { place, response }) {
  // Observe the native renderer and actual decoded audio on this page, leaving their playback intact.
  await page.evaluate(async () => {
    const { OfficialFx } = await import('/js/render/vfx/system.js');
    const { audio } = await import('/js/audio.js');
    const record = window.labMedia = { effects: [], casts: [], sounds: [], buffers: 0 };
    const add = OfficialFx.prototype._add;
    OfficialFx.prototype._add = function(fx) { add.call(this, fx); record.effects.push(fx.def.key); };
    const events = audio.handleBattleEvents.bind(audio);
    audio.handleBattleEvents = batch => {
      for (const e of batch) if (e[0] === 'skill' && e[2]) record.casts.push(e[1]);
      return events(batch);
    };
    const play = audio.unit.bind(audio);
    audio.unit = (...args) => { record.sounds.push(args.slice(0, 4)); return play(...args); };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) {
      if (this.buffer?.duration > .01) record.buffers++;
      return start.apply(this, args);
    };
  });
  await page.select('#lab-round', '14');
  const ids = () => page.$$eval('#lab-unit option', list => list.map(o => o.value));
  await page.select('#lab-bond', '炎');
  assert.ok((await ids()).includes('char_103_angel'));
  assert.ok(!(await ids()).includes('char_134_ifrit'));
  await page.select('#lab-unit', 'char_103_angel');
  await page.select('#lab-skill', '1');
  const selfSelect = await place(9, 3);
  assert.equal(selfSelect.presentation.field.units.find(u => u.kind === 'op').diy.charId, 'char_103_angel');
  await page.waitForSelector('.lab-marker[data-modeled="true"]');
  await page.click('#lab-remove');
  await page.waitForFunction(() => !document.querySelector('.lab-marker'));
  await page.select('#lab-tier', '1');
  assert.ok(!(await ids()).includes('char_103_angel'));
  await page.select('#lab-bond', '精准');
  assert.ok((await ids()).includes('chess_char_1_07_a'));
  assert.ok(!(await ids()).includes('chess_char_1_09_a'));
  await page.type('#lab-search', '不存在的单位');
  assert.ok(await page.$('#lab-unit:disabled'));
  await page.focus('#lab-search');
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await page.select('#lab-unit', 'chess_char_1_07_a');
  await page.select('#lab-skill', '1');
  const prep = await place(12, 8);
  assert.equal(prep.units[0].model.skillIndex, 1);
  const changed = response('create');
  await page.select('#lab-inspect-skill', '0');
  const updated = await (await changed).json();
  const op = updated.presentation.field.units.find(u => u.kind === 'op');
  assert.equal(op.skillIndex, 0);
  await page.click('#lab-next-map');
  await page.select('#lab-tier', '3');
  await page.select('#lab-bond', '萨卡兹');
  assert.ok(!(await ids()).includes('chess_mon_enemy_1195_sfyin'));
  await page.select('#lab-unit', 'chess_mon_enemy_1229_darmy');
  assert.equal(await page.$('#lab-skill'), null);
  await place(16, 8);
  await page.click('#lab-prev-map');
  assert.deepEqual(await page.evaluate(() => ['#lab-tier', '#lab-bond'].map(id => document.querySelector(id).value)), ['1', '精准']);
  await page.waitForSelector('#lab-start:enabled');
  await page.click('#lab-start');
  await page.waitForSelector('.lab-board[data-scene="battle"] .lab-battle-host canvas');
  await page.waitForFunction(id => window.labMedia.casts.includes(id) && window.labMedia.effects.some(key => key.startsWith('swllow_skill_01'))
    && window.labMedia.sounds.some(([def, kind, , slot]) => def === 'char_367_swllow' && kind === 'attack' && slot === 0)
    && window.labMedia.buffers > 0, { timeout: 18000 }, op.id);
  await page.click('#lab-pause');
  const read = () => page.evaluate(() => ({ tick: document.querySelector('#lab-time').dataset.tick, casts: window.labMedia.casts.length }));
  const played = await read();
  await delay(300);
  assert.deepEqual(await read(), played);
  const decoded = await page.evaluate(async () => {
    const { audio } = await import('/js/audio.js');
    return [...audio.bufBytes.keys()];
  });
  assert.ok(decoded.some(p => p.includes('/char_367_swllow/')), 'the operator voice was decoded');
  assert.ok(decoded.some(p => p.includes('revxbow')), 'the operator attack or impact was decoded');
}
