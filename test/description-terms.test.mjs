import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const client of ['game', 'game_ops']) {
  const { parseRichText } = await import('../' + client + '/public/js/ui/richText.js');
  const { descriptionSegments } = await import('../' + client + '/public/js/ui/descriptionTerms.js');
  test(client + ' preserves official styling, separates overlapping terms and scopes monster vocabulary', () => {
    const markup = '在<@ba.vup>摄影区域及校准格</>施加破绽\\n<获得时>施加破绽。';
    const parts = descriptionSegments(parseRichText(markup), true);
    assert.equal(parts.map(p => p.br ? '\n' : p.text).join(''), '在摄影区域及校准格施加破绽\n<获得时>施加破绽。');
    const keywords = parts.filter(p => p.definition);
    assert.deepEqual(keywords.map(p => p.text), ['摄影区域', '校准格', '破绽', '破绽']);
    assert.deepEqual(keywords[0].cls, ['ba.vup']);
    assert.match(keywords[2].definition, /4 秒.*独立.*8 层.*强制击倒/);
    const aliases = descriptionSegments(parseRichText('潮痕、潮水、潮格'), true).filter(p => p.definition);
    assert.equal(aliases.length, 3);
    assert.equal(new Set(aliases.map(s => s.definition)).size, 1);
    const official = descriptionSegments(parseRichText('校准重力模块，鼓舞士气；获得<$ba.inspire>鼓舞</>。'));
    assert.deepEqual(official.filter(p => p.definition).map(p => p.text), ['鼓舞']);
    assert.match(official.find(p => p.definition).definition, /基础属性/);
    assert.match(descriptionSegments(parseRichText('获得鼓舞'), true).at(-1).definition, /12%/);
    assert.equal(descriptionSegments(parseRichText('<$unlisted>余火</>'), true)[0].term, true);
  });
}

const chrome = process.env.CHROME_PATH || '';
test('real lab monster trait and equipped operator skills expose accessible term explanations', {
  skip: !(process.env.SP_E2E === '1' && existsSync(chrome)), timeout: 90000,
}, async t => {
  const { startServer } = await import('../game_ops/server/index.js');
  const { createBalanceStore } = await import('../bridge/balance-store.js');
  const { createBalanceAdmin } = await import('../bridge/balance-admin.js');
  const { createRoundScalingStore } = await import('../bridge/round-scaling.js');
  const { labData } = await import('../bridge/balance-lab-data.js');
  const { operators, monsters } = labData({ revised: true });
  const dog = monsters.find(m => m.trait?.desc.includes('破绽'));
  const op = operators.find(m => m.skills.some(s => s.description.includes('<$ba.buffres>')) &&
    m.skills.some(s => s.description.includes('<$ba.tremble>')));
  const dir = mkdtempSync(join(tmpdir(), 'sp-glossary-'));
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  server = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins'),
    balanceAdmin: createBalanceAdmin(createBalanceStore({ overrideFile: join(dir, 'balance.json') }), { revised: true }),
    roundScaling: createRoundScalingStore({ overrideFile: join(dir, 'rounds.json') }) });
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--disable-webgl'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1360, height: 900 });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(server.url + '/studio/round-scaling.html');
  await page.waitForFunction(() => document.querySelector('#login').matches(':modal'));
  await page.type('#studio-key', server.studio.balanceKey);
  await page.click('#key-form button');
  await page.click('[data-section="lab"]');
  await page.waitForSelector('#lab-unit');
  const place = async (id, side, skill) => {
    await page.select('#lab-unit', id);
    if (skill !== undefined) await page.select('#lab-skill', String(skill));
    await page.click('.lab-board[data-board-side="' + side + '"] [data-placeable="true"]');
    await page.waitForSelector('.fwheel:focus');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.lab-inspected [data-hp]');
  };
  await place(op.id, 'operator', op.skills.find(s => s.description.includes('<$ba.buffres>')).index);
  const term = '.lab-skill-desc [role="term"]';
  assert.equal(await page.$eval(term, e => e.textContent), '抵抗');
  await page.hover(term);
  const tip = '.rt-term-tip[role="tooltip"].is-shown';
  await page.waitForSelector(tip);
  assert.match(await page.$eval(tip, e => e.textContent), /缩短一半/);
  await page.select('#lab-inspect-skill', String(op.skills.find(s => s.description.includes('<$ba.tremble>')).index));
  await page.waitForFunction(s => document.querySelector(s)?.textContent === '战栗', {}, term);
  assert.ok(await page.$('.lab-skill-desc .rt-vup'));
  await page.click('#lab-next-map');
  await place(dog.id, 'monster');
  const keyword = await page.waitForFunction(() => [...document.querySelectorAll('.lab-inspected [role="term"]')]
    .find(e => e.textContent === '破绽'));
  const anchor = keyword.asElement();
  await anchor.focus();
  await page.waitForFunction(() => document.querySelector('.rt-term-tip.is-shown')?.textContent.includes('8 层'));
  assert.equal(await anchor.evaluate(e => document.getElementById(e.getAttribute('aria-describedby'))?.getAttribute('role')), 'tooltip');
  assert.match(await page.$eval(tip, e => e.textContent), /4 秒.*独立.*8 层.*强制击倒/);
  await page.keyboard.press('Escape');
  await page.waitForSelector(tip, { hidden: true });
  await anchor.click();
  await page.waitForSelector(tip);
  assert.deepEqual(errors, []);
});

test('the invasion client shows tooltips in the official chess detail and active bond popup', {
  skip: !(process.env.SP_E2E === '1' && existsSync(chrome)), timeout: 60000,
}, async t => {
  const { startServer } = await import('../game/server/index.js');
  const { labData } = await import('../bridge/balance-lab-data.js');
  const { invasion } = labData({ revised: true });
  const monster = Object.values(invasion.chess).find(c => c.invasionTraitView?.desc.includes('破绽') && !c.isGolden);
  const bond = Object.values(invasion.bonds).find(b => b.stages?.[0].desc.includes('破绽'));
  const dir = mkdtempSync(join(tmpdir(), 'sp-game-glossary-'));
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  server = await startServer({ host: '127.0.0.1', port: 0, quiet: true, pluginsDir: join(dir, 'plugins') });
  const { default: puppeteer } = await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--disable-webgl'] });
  const page = await browser.newPage();
  // The component uses the same content-set switch that installs the room's revised monster records.
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isNavigationRequest() && request.resourceType() === 'document') {
      void request.respond({ status: 200, contentType: 'text/html', body: '<link rel="stylesheet" href="/css/components.css"><link rel="stylesheet" href="/css/screens/game-panels.css"><script type="importmap">{"imports":{"preact":"/vendor/preact.module.js","preact/hooks":"/vendor/hooks.module.js","htm":"/vendor/htm.module.js"}}</script><main></main>' });
    } else void request.continue();
  });
  await page.goto(server.url);
  await page.evaluate(async (chess, bond) => {
    const { data } = await import('/js/data.js');
    const { ChessDetail } = await import('/js/ui/detailPanel.js');
    const { BondPopup } = await import('/js/ui/bondStrip.js');
    const { TooltipLayer, html } = await import('/js/ui/components.js');
    const { render } = await import('/vendor/preact.module.js');
    data.setContent({ id: 'invasion', values: { chess: { [chess.chessId]: chess }, bonds: { [bond.bondId]: bond } } });
    render(html`<div><${ChessDetail} chess=${chess} bonds=${[]} /><${BondPopup} bondId=${bond.bondId}
      entry=${{ count: bond.stages[0].threshold, tier: 1, active: true }} /><${TooltipLayer} /></div>`, document.querySelector('main'));
  }, monster, bond);
  for (const container of ['.dsec--talent', '.bpop__sec--now', '.bpop__sec:not(.bpop__sec--now)']) {
    const anchor = await page.waitForFunction(selector => [...document.querySelectorAll(selector + ' [role="term"]')].find(e => e.textContent === '破绽'), {}, container);
    await anchor.asElement().focus();
    await page.waitForFunction(() => document.querySelector('.rt-term-tip.is-shown')?.textContent.includes('8 层'));
    assert.equal(await anchor.asElement().evaluate(e => document.querySelector('.rt-term-tip').id === e.getAttribute('aria-describedby')), true);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.rt-term-tip', { hidden: true });
  }
});
