import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startServer } from '../game_ops/server/index.js';
import { createBalanceAdmin } from '../bridge/balance-admin.js';
import { createBalanceStore } from '../bridge/balance-store.js';
import { createRoundScalingStore } from '../bridge/round-scaling.js';

const chrome = process.env.CHROME_PATH || '';
test('each editor visit requires a key; catalog filters, portraits and editable descriptions survive the normal editor workflow', {
  skip: !(process.env.SP_E2E === '1' && existsSync(chrome)), timeout: 45000,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-balance-browser-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createBalanceStore({ overrideFile: join(dir, 'unit-settings.json') });
  const roundScaling = createRoundScalingStore({ overrideFile: join(dir, 'round-settings.json') });
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'), roundScaling, balanceAdmin: createBalanceAdmin(store) });
  t.after(() => srv.close());
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  const browser = await puppeteer.launch({ headless: true, executablePath: chrome, args: ['--no-first-run', '--disable-gpu'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(srv.url + '/studio/round-scaling.html');
  const key = srv.studio.balanceKey;
  // Simulate a browser with a remembered ordinary studio key and a bookmark from the previous release.
  await page.evaluate(k => localStorage.setItem('sp.studioKey', k), srv.studio.key);
  let reads = 0;
  page.on('request', req => {
    if (/\/studio\/api\/(balance|round-scaling)$/.test(req.url()) && req.method() === 'GET') reads++;
  });
  await page.goto('about:blank');
  await page.goto(srv.url + '/studio/round-scaling.html#key=' + key);
  const locked = async () => page.waitForFunction(() => document.querySelector('#login').matches(':modal') &&
    document.querySelector('#editor').hidden && document.querySelector('#studio-key').value === '' && location.hash === '');
  await locked();
  assert.equal(reads, 0);
  const signIn = async value => {
    await page.type('#studio-key', value);
    await page.click('#key-form button');
  };
  await signIn('incorrect-credential-value');
  await page.waitForFunction(() => document.querySelector('#login-message').textContent.includes('无效'));
  assert.equal(await page.$eval('#editor', el => el.hidden), true);
  await page.$eval('#studio-key', el => { el.value = ''; });
  await signIn(key);
  await page.waitForFunction(() => !document.querySelector('#editor').hidden && !document.querySelector('#values').disabled);
  assert.deepEqual(await page.$$eval('#sections button', buttons => buttons.map(b => b.dataset.section)),
    ['rounds', 'operators', 'monsters', 'allianceBonds', 'invasionBonds', 'economy', 'lab']);
  const fill = async (selector, value) => page.$eval(selector, (input, v) => {
    input.value = String(v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  const save = async () => {
    await page.click('#save');
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已保存'));
  };
  await fill('[data-round="1"][data-stat="atk"]', 1.77);
  await save();
  assert.equal(roundScaling.read().curve[1].atk, 1.77);
  const selected = '#record-list [aria-pressed="true"]';
  const filter = (kind, value) => page.click('[data-filter="' + kind + '"][data-value="' + value + '"]');
  // 折桠 is 1阶 / 乌萨斯 in the current season and 2阶 / 坚守 in the second season.
  await page.click('[data-section="operators"]');
  await page.type('#search', '折桠');
  await filter('tier', 2);
  await page.click('[data-kind="bond"] summary');
  await filter('bond', '坚守');
  await page.click('[data-kind="role"] summary');
  await filter('role', '重装');
  assert.equal(await page.$eval(selected, el => el.dataset.id), 'char_4207_branch');
  assert.match(await page.$eval('#entry-group', el => el.textContent), /2阶/);
  assert.match(await page.$eval('#entry-bonds', el => el.textContent), /坚守/);
  await filter('bond', '乌萨斯');
  assert.equal(await page.$(selected), null);
  await filter('tier', 1);
  assert.equal(await page.$eval(selected, el => el.dataset.id), 'char_4207_branch');
  await page.click('[data-section="rounds"]');
  for (const [section, field] of [['operators', 'maxHp'], ['monsters', 'atk'], ['allianceBonds', 'threshold1'], ['invasionBonds', 'threshold1']]) {
    await page.click('[data-section="' + section + '"]');
    if (section === 'monsters') {
      await filter('tier', 1);
      await page.click('[data-kind="bond"] summary');
      await filter('bond', '炎');
    }
    const id = await page.$eval(selected, el => el.dataset.id);
    assert.ok(id);
    await page.type('#search', id);
    assert.equal(await page.$eval(selected, el => el.dataset.id), id);
    const unit = field !== 'threshold1';
    if (unit) {
      await page.waitForFunction(() => ['#entry-portrait img', '#record-list [aria-pressed="true"] img']
        .every(s => document.querySelector(s)?.naturalWidth > 0));
    } else {
      await page.click('#description-editor summary');
      await fill('#description-text', '验收：{threshold1} 人激活。');
    }
    const sel = '[data-field="' + field + '"]';
    const original = await page.$eval(sel, el => el.valueAsNumber);
    const value = field === 'threshold1' ? 1 : original + 7;
    assert.notEqual(original, value);
    await fill(sel, value);
    await save();
    assert.equal(store.read().overrides[section][id][field], value);
    if (!unit) {
      assert.equal(await page.$eval('#entry-description', el => el.textContent), '验收：' + value + ' 人激活。');
      await page.click('#reload');
      await page.waitForFunction(() => !document.querySelector('#values').disabled);
      assert.equal(await page.$eval('#description-text', el => el.value), '验收：{threshold1} 人激活。');
      await page.click('#reset-description');
    }
    const reset = '#entry-fields .field:has(' + sel + ') button';
    await page.click(reset);
    await save();
    assert.equal(store.read().overrides[section][id], undefined);
  }
  await fill('#description-text', '{unknown}');
  assert.equal(await page.$eval('#description-text', el => el.checkValidity()), false);
  page.once('dialog', dialog => dialog.accept());
  await page.click('[data-section="rounds"]');
  await fill('[data-round="2"][data-stat="atk"]', 1.78);
  await save();
  assert.equal(roundScaling.read().curve[2].atk, 1.78);
  await page.reload();
  await locked();
  await signIn(key);
  await page.waitForSelector('#editor:not([hidden])');
  assert.equal(await page.$eval('[data-round="1"][data-stat="atk"]', el => el.valueAsNumber), 1.77);
  await page.setViewport({ width: 375, height: 740 });
  await page.click('[data-section="operators"]');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto('about:blank');
  await page.goBack();
  await locked();
  await signIn(key);
  await page.waitForSelector('#editor:not([hidden])');
  await page.click('#logout');
  await locked();
  assert.deepEqual(errors, []);
});
