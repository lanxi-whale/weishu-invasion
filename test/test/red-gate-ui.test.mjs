import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import '../bridge/invasion-default.js';
import { compileInvasionData } from '../bridge/invasion-design.js';
import { startServer } from '../game/server/index.js';
import { GameData } from '../game/server/match/gamedata.js';
import { MatchCombat } from '../game/server/match/match/combat.js';
import { gateTimeline } from '../game/server/match/gateFormation.js';
import { applyInvasionOrders } from '../game/server/match/invasionWave.js';
const version = 'act3autochess@V3_1_1';

test('private monster formation is available from the actual published default season', {timeout:45000}, async t => {
  const server=await startServer({port:0,host:'127.0.0.1',quiet:true,transformData:compileInvasionData});
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.port;
  for(const id of server.versions.ids){
    const data=server.versions.data(id);
    assert.equal(data.config.invasionRuleset,'red-gates',id);
    assert.equal(data.config.monsterOnly,true,id);
    assert.equal(Object.keys(data.invasionDesign.traits).length,187);
    assert.ok(data.stages.act3autochess_ops01,id);
  }
  const prefix=server.versions.csOf(version).slice(0,16);
  const json=await (await fetch(base+'/cs/'+prefix+'/index.json')).json();
  assert.equal((await (await fetch(base+json.data.config.url)).json()).monsterOnly,true);
  assert.equal((await (await fetch(base+json.data.invasionDesign.url)).json()).ruleset,'red-gates');
  assert.equal((await fetch(base+'/js/ui/redGateAxes.js')).status,200);
  assert.equal((await fetch(base+'/css/screens/red-gates.css')).status,200);
});

test('monster leader tiles only show the activation badge, with names in the detail pane', {
  skip:!existsSync(process.env.CHROME_PATH||''), timeout:45000,
}, async t=>{
  const server=await startServer({port:0,host:'127.0.0.1',quiet:true,transformData:compileInvasionData});
  t.after(()=>server.close());
  const {default:puppeteer}=await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-first-run','--disable-gpu']});
  t.after(()=>browser.close());
  const page=await browser.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().endsWith('/js/main.js') ? r.respond({contentType:'text/javascript',body:''}) : r.continue());
  await page.goto('http://127.0.0.1:'+server.port+'/',{waitUntil:'domcontentloaded'});
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  await page.evaluate(async prefix=>{
    const {render,h}=await import('/vendor/preact.module.js');
    const {BandDraftScreen}=await import('/js/screens/bandDraft.js');
    const {data}=await import('/js/data.js');
    const {store}=await import('/js/store.js');
    const {data:files}=await (await fetch('/cs/'+prefix+'/index.json')).json();
    const values=Object.fromEntries(await Promise.all(['bands','config','enemies'].map(async name=>
      [name,await (await fetch(files[name].url)).json()])));
    data.setContent({id:prefix,values});
    store.patch('me',{playerId:'me'});
    store.patch('match',{public:{modeId:'mode_single_normal',phase:'BAND_DRAFT',players:[{playerId:'me',name:'me'}]}});
    const host=document.createElement('div');
    document.body.append(host);
    render(h(BandDraftScreen,{}),host);
  },server.versions.csOf(version).slice(0,16));
  await page.waitForSelector('.dband__strategy',{timeout:5000});
  for(const [width,height] of [[1600,900],[844,390]]){
    await page.setViewport({width,height});
    const tiles=await page.$$eval('.dband[data-band]',nodes=>nodes.map(el=>({
      label:el.getAttribute('aria-label'),id:el.dataset.band,
      badge:el.querySelector('.dband__strategy')?.textContent.trim(),
      hasName:!!(el.title||el.querySelector('.dband__name,.dband__strategy b,[title]:not([title=""])')),
    })));
    assert.equal(tiles.length,17);
    assert.equal(tiles.filter(x=>x.badge==='主动').length,5);
    assert.equal(tiles.filter(x=>x.badge==='被动').length,12);
    assert.equal(new Set(tiles.map(x=>x.label)).size,17);
    for(const tile of tiles){
      assert.ok(!tile.hasName,tile.id);
      const detail=await page.$eval('[data-band="'+tile.id+'"]',async el=>{
        el.click();
        await new Promise(ok=>requestAnimationFrame(ok));
        return ['.draft-detail__name','.draft-leader__title','.draft-leader__tip'].map(q=>document.querySelector(q)?.textContent);
      });
      assert.ok(detail[0]&&tile.label.includes(detail[0])&&detail[1]&&tile.label.includes(detail[1]),tile.id);
      assert.match(detail[2],/用法/);
    }
  }
  assert.deepEqual(errors,[]);
});

test('the running client shows two usable, ordered and collapsible gates at desktop and phone sizes', {
  skip:!existsSync(process.env.CHROME_PATH||''),timeout:65000,
},async t=>{
  const server=await startServer({port:0,host:'127.0.0.1',quiet:true,transformData:compileInvasionData});
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.port;
  const gd=new GameData(server.versions.data(version),'mode_multi_normal');
  const m=Object.assign(Object.create(MatchCombat.prototype),{gd,round:6,players:new Map(),disabledBonds:[]});
  const line=['1195_sfyin','1007_slime','1199_sfjin','1197_sfshu','1021_bslime','1305_mhslim','1213_mtrsnp','1040_bombd',
    '10054_cjhot','10031_cnvsld'].map((k,i)=>({uid:i+1,chessId:'chess_mon_enemy_'+k,r:i<5?16:13,c:8+i%5,sourcePlayerId:'one', training:i===0?{def:20}:{}}));
  const sp=applyInvasionOrders(m,m._baseMonsterSpawns(line));
  const props={gates:{rows:gateTimeline(sp),cards:Object.fromEntries(sp.map(s=>[s.uid,{...s.invasionBonds.plan,
    gate:s.preview.gate,stats:s.stats,trained:s.invasionBonds.trained,active:s.invasionBonds.active,enemyKey:s.enemyKey}]))},
    board:line.map(c=>({uid:c.uid,id:c.chessId,lastTraining:c.uid===1?20:0})), records:Object.fromEntries(line.map(c=>[c.chessId,gd.chess(c.chessId)]))};
  const {default:puppeteer}=await import('../game_ops/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js');
  const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-first-run','--disable-gpu']});
  t.after(()=>browser.close());
  const page=await browser.newPage(), errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(String(e)));
  // Mount the production component and styles in isolation from the intro film.
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().endsWith('/js/main.js') ? r.respond({contentType:'text/javascript',body:''}) : r.continue());
  await page.goto(base+'/',{waitUntil:'domcontentloaded'});
  await page.evaluate(async props=>{
    const {render,h}=await import('/vendor/preact.module.js');
    const {RedGateAxes}=await import('/js/ui/redGateAxes.js');
    const {data}=await import('/js/data.js');
    await data.load('assets');
    const shell=document.createElement('div');
    shell.innerHTML='<div class="gm gm--prep screen"><div class="gm__hud"></div></div>';
    shell.style.cssText='position:fixed;inset:0;z-index:9999;background:linear-gradient(20deg,#1b1917,#6f5c52)';
    document.body.append(shell);
    document.documentElement.style.fontSize='min(5.208333vw,9.259259vh)';
    render(h(RedGateAxes,{...props,getChess:id=>props.records[id],onDetails:uid=>shell.dataset.peek=String(uid)}),shell.firstElementChild.firstElementChild);
  },props);
  for(const [width,height] of [[1600,900],[1280,720],[844,390]]){
    await page.setViewport({width,height});
    await page.waitForSelector('.gate-axes__entry');
    await page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
    const list=await page.$$eval('.gate-axes__lane',lanes=>lanes.map(el=>[...el.querySelectorAll('button')].map(btn=>Number(btn.dataset.uid))));
    assert.deepEqual(list,['upper','lower'].map(g=>props.gates.rows.filter(c=>c.gate===g).map(c=>c.uid)));
    const stack=await page.$$eval('.gate-axes__entry',els=>els.map(el=>({
      uid:Number(el.dataset.uid),layers:el.querySelectorAll('.gate-layer').length,
      badge:Number(el.querySelector('.gate-number')?.textContent), label:el.getAttribute('aria-label'),
      inside:[...el.querySelectorAll('.gate-layer,.gate-number')].every(e=>{
        const b=e.getBoundingClientRect(),p=el.getBoundingClientRect(),name=el.querySelector('.gate-when b').getBoundingClientRect();
        return b.left>=p.left && b.top>=p.top-1 && b.right<=name.left+.5 && b.bottom<=p.bottom+1;
      }),
    })));
    assert.equal(stack.length,line.length);
    for(const item of stack) {
      const count=sp.filter(s=>s.uid===item.uid).reduce((n,s)=>n+s.count,0);
      assert.equal(item.badge,count);
      assert.equal(item.layers,count);
      assert.ok(item.inside,'stack crossed adjacent content: '+JSON.stringify({width,item}));
      assert.ok(item.label.includes(count+'只'));
    }
    await page.click('.gate-axes__entry[data-uid="1"]');
    await page.waitForSelector('.gate-axes__peek',{timeout:1800});
    const bounds=await page.evaluate(()=>['.gate-axes','.gate-axes__peek'].map(q=>{
      const el=document.querySelector(q),{left,top,right,bottom}=el.getBoundingClientRect();
      return left>=0 && right<=innerWidth && top>=0 && bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1;
    }));
    if(process.env.GATE_SHOTS) await page.screenshot({path:join(process.env.GATE_SHOTS,'axes-'+width+'.png')});
    assert.deepEqual(bounds,[true,true]);
    assert.match(await page.$eval('.gate-axes__peek',el=>el.innerText),/成双落印/);
    assert.match(await page.$eval('.gate-axes__peek',el=>el.innerText),/上回合成长.*20/);
    assert.match(await page.$eval('.gate-peek__grow',el=>el.innerText),/防御 \+20 \/ 210/);
    const jump = await page.$eval('button.gate-link[data-jump]', el => ({
      uid: Number(el.dataset.jump), badge: el.querySelector('.gate-link__dest').innerText,
    }));
    const dest = props.gates.rows.find(r => r.uid === jump.uid);
    assert.notEqual(dest.uid, 1);
    assert.equal(jump.badge, (dest.gate === 'upper' ? 'A' : 'B') + '#' + String(dest.rank).padStart(2,'0'));
    await page.click('button.gate-link[data-jump]');
    await page.waitForFunction(id => document.querySelector('.gate-axes__entry.is-picked')?.dataset.uid === String(id), {}, jump.uid);
    const inRail = await page.$eval('.gate-axes__entry.is-picked',el=>{
      const rail=el.closest('.gate-axes__scroll').getBoundingClientRect();
      const bounds=el.getBoundingClientRect();
      return bounds.bottom<=rail.bottom+1 && bounds.top>=rail.top-1;
    });
    assert.ok(inRail);
    await page.click('button.gate-link[data-jump="1"]');
    await page.waitForFunction(() => document.querySelector('.gate-axes__entry.is-picked')?.dataset.uid === '1');
    await page.click('.gate-axes__peek [data-close]');
    await page.click('.gate-axes__help');
    await page.waitForSelector('.gate-axes__peek');
    assert.match(await page.$eval('.gate-axes__peek',el=>el.innerText),/0\.2.*秒/);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gate-axes__peek',{hidden:true});
    await page.click('.gate-axes__toggle');
    await page.waitForSelector('.gate-axes__lane',{hidden:true});
    await page.click('.gate-axes__toggle');
  }
  // The reported line-up: three apprentices, two hounds and two drones.
  const original = ['10156_mncrer','1000_gopro_2','1407_hummbd'];
  const example = original.map((k,i)=>{
    const id='chess_mon_enemy_'+k;
    return {uid:71+i,chessId:i===0?gd.chess(id).goldenId:id,r:[16,12,13][i],c:[8,7,8][i],sourcePlayerId:'one'};
  });
  const wave=applyInvasionOrders(m,m._baseMonsterSpawns(example));
  assert.deepEqual(gateTimeline(wave).map(r=>[r.ms,r.count,r.rank]),[[526,2,1],[1429,2,2],[2000,3,1]]);
  const demo={gates:{rows:gateTimeline(wave),cards:Object.fromEntries(wave.map(s=>[s.uid,{...s.invasionBonds.plan,
    gate:s.preview.gate,stats:s.stats,trained:s.invasionBonds.trained,active:s.invasionBonds.active,enemyKey:s.enemyKey}]))},
    board:example.map(c=>({uid:c.uid,id:c.chessId,golden:!!gd.chess(c.chessId).isGolden})),
    records:Object.fromEntries(example.map(c=>[c.chessId,gd.chess(c.chessId)]))};
  const mount=props=>page.evaluate(async props=>{
    const {render,h}=await import('/vendor/preact.module.js');
    const {RedGateAxes}=await import('/js/ui/redGateAxes.js');
    const shell=document.querySelector('.gm__hud');
    render(h(RedGateAxes,{...props,getChess:id=>props.records[id],onDetails:()=>{}}),shell);
    await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
  },props);
  await mount(demo);
  for(const [width,height] of [[1955,1132],[1600,900],[1280,720],[844,390]]) {
    await page.setViewport({width,height});
    await page.waitForSelector('[data-uid="71"]');
    const groups=await page.$$eval('.gate-axes__entry',list=>list.map(el=>[
      el.querySelector('.gate-when b').textContent,el.querySelector('.gate-rank').textContent,
      el.querySelectorAll('.gate-layer').length,Number(el.querySelector('.gate-number').textContent)]));
    assert.deepEqual(groups,[['新手祭司学徒','01',3,3],['猎狗pro','01',2,2],['远眺','02',2,2]]);
    assert.equal(await page.$eval('.gate-count',e=>e.textContent),'3组 · 7只');
    if (process.env.GATE_SHOTS) await page.screenshot({path:join(process.env.GATE_SHOTS,'stack-'+width+'.png')});
    await page.click('[data-uid="71"]');
    await page.waitForSelector('.gate-axes__peek');
    assert.match(await page.$eval('.gate-axes__peek',e=>e.textContent),/3只/);
    assert.match(await page.$eval('.gate-axes__peek',e=>e.textContent),/对门第一个单位/);
    if (process.env.GATE_SHOTS) await page.screenshot({path:join(process.env.GATE_SHOTS,'stack-open-'+width+'.png')});
    await page.click('[data-close]');
  }
  await page.setViewport({width:1280,height:720});
  const varying=structuredClone(demo);
  varying.gates.rows.forEach(r=>{r.count=({71:1,72:5,73:9})[r.uid];});
  await mount(varying);
  assert.deepEqual(await page.$$eval('.gate-axes__entry',els=>els.map(el=>el.querySelectorAll('.gate-layer').length)),[1,5,9]);
  // Exercise the real server command and both control paths, not just a static description.
  const { makeMatch }=await import('../game/test/match/harness.js');
  const open=band=>{
    const h=makeMatch({mode:'coop',humans:1,seed:4,data:gd.raw});
    t.after(()=>h.m.dispose());
    h.start().toPrep(1,{band});
    const player=h.ps('p_0');
    if (band==='band_dance') {h.m.round=3;player.startRound(3);}
    player.funds=5;player.board.clear();
    const uids=[];
    for(const [key,r,c] of [['1007_slime',16,8],['1007_slime',16,9],['1000_gopro_2',13,8],['1407_hummbd',16,11]]){
      const unit=player.newPiece('chess','chess_mon_enemy_'+key);
      player.board.set(r+','+c,unit);uids.push(unit.uid);
    }
    player.recompute();
    return {player,uids};
  };
  const renderOrders=async player=>{
    const v=player.privateView();
    await page.evaluate(async props=>{
      const {render,h}=await import('/vendor/preact.module.js');
      const {RedGateAxes}=await import('/js/ui/redGateAxes.js');
      const shell=document.querySelector('.gm__hud');
      render(h(RedGateAxes,{...props,getChess:id=>props.records[id],editable:true,onDetails:()=>{},
        onCommand:async (id,target)=>window.execOrder(id,target)}),shell);
      await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));
    },{gates:v.gates,command:v.invasionCommand,strategy:player.gd.band(player.bandId).invasionStrategy,board:v.board,
      records:Object.fromEntries(v.board.map(c=>[c.id,gd.chess(c.id)]))});
  };
  let active=null;
  await page.exposeFunction('execOrder',(effectId,target)=>active.m.handle(active.playerId,{t:'g.command',effectId,target}).ok);
  for(const [width,height] of [[1600,900],[844,390]]){
    await page.setViewport({width,height});
    for(const [band,expected,idx] of [['amiya',{gate:'upper'},[0]],['jenga',null,[0,3]],['survive',null,[3]],['transfer',null,[2]],['dance',null,[1]]]){
      const {player,uids}=open('band_'+band);
      active=player;
      await renderOrders(player);
      assert.equal(await page.$$eval('.gate-leader__open',e=>e.length),1);
      await page.click('.gate-leader__open');
      const yes='.gate-leader__confirm';
      await page.waitForSelector(yes);
      assert.ok(await page.$eval(yes,e=>e.disabled));
      for(const i of idx) await page.click('.gate-axes__entry[data-uid="'+uids[i]+'"]');
      const selection=expected??{uid:uids[idx[0]],...(idx.length>1?{otherUid:uids[idx[1]]}:{})};
      assert.match(await page.$eval('.gate-leader__target',e=>e.textContent),/A0|B0|上门/);
      assert.ok(!await page.$eval(yes,e=>e.disabled));
      const fits=await page.$eval(yes,e=>{
        const r=e.getBoundingClientRect();
        return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight && r.top>=0;
      });
      assert.ok(fits,width+' '+band);
      if (process.env.GATE_SHOTS&&band==='jenga') await page.screenshot({path:join(process.env.GATE_SHOTS,'pull-'+width+'.png')});
      await page.click(yes);
      await page.waitForSelector(yes,{hidden:true});
      assert.deepEqual(player.invasionOrder.target,selection);
      await renderOrders(player);
      assert.match(await page.$eval('.gate-leader__open',e=>e.textContent),/已用/);
      await page.click('.gate-axes__entry.has-leader');
      assert.ok((await page.$eval('.gate-peek__leader',e=>e.textContent)).includes(player.gd.band(player.bandId).strategyName));
      if (process.env.GATE_SHOTS&&band==='amiya') await page.screenshot({path:join(process.env.GATE_SHOTS,'cover-'+width+'.png')});
      await page.click('[data-close]');
    }
    const shot=open('band_survive');
    shot.player.funds=0;
    active=shot.player;
    await renderOrders(active);
    await page.click('.gate-leader__open');
    assert.equal(await page.$('.gate-leader__confirm'),null);
    assert.match(await page.$eval('.gate-leader__target',e=>e.textContent),/资金不足/);
    active.funds=1;
    await renderOrders(active);
    await page.click('.can-target');
    assert.ok(!await page.$eval('.gate-leader__confirm',e=>e.disabled));
    active.board.delete('16,11');
    active.recompute();
    await renderOrders(active);
    assert.equal(await page.$('.gate-leader__confirm'),null);
    await page.click('[data-close]');
    const {player}=open('band_emperor');
    await renderOrders(player);
    assert.match(await page.$eval('.gate-leader__open',e=>e.textContent),/双线合击/);
    await page.click('.gate-leader__open');
    assert.equal(await page.$('.gate-leader__confirm'),null);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.gate-axes__peek',{hidden:true});
  }
  assert.deepEqual(errors,[]);
});
