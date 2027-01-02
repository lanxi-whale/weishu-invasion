import { useLayoutEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon } from './components.js';
import { Img } from './gameComponents.js';
import { enemyIconUrl, chessAvatarUrl } from './assetUrls.js';
import { useGateOrder } from './redGateOrders.js';
import { data } from '../data.js';
import { t } from '../../../shared/i18n.js';

const clock = ms => Number((ms / 1000).toFixed(3)) + 's';
const padded = value => String(value).padStart(2, '0');
const label = gate => gate === 'upper' ? t('上方红门') : t('下方红门');

const amount = n => t('{n}只', { n });
const total = rows => t('{units}组 · {n}只', { units: rows.length, n: rows.reduce((sum,r)=>sum+r.count,0) });
const period = row => clock(row.ms) + (row.count > 1 ? ' – ' + clock(row.ms + (row.count-1)*200) : '');

// Keep A02 facing B02. An equal-time result at a different rank gets a
// partner badge rather than inserting blank rows between consecutive units.
function gateRows(rows) {
  const lanes = { upper: [], lower: [] };
  for (const row of rows) lanes[row.gate].push(row);
  return { lanes, size: Math.max(lanes.upper.length, lanes.lower.length) };
}

function GateFocus({ focus, byId, clear, onDetails, onJump }) {
  const { plan, rec, trait, lastTraining } = byId.get(focus.uid);
  const info = trait?.lesson;
  const stat = plan.stats;
  const received = plan.incoming.find(link => link.leader);
  const leader = plan.leader || (received && { title:received.name, text:
    t('来自') + ' ' + byId.get(received.uid)?.rec?.name + ' · ' + received.text });
  const links = (list, out) => list.map((item, i) => {
    const target = byId.get(item.uid);
    const dest = item.uid !== focus.uid && target?.position;
    const badge = dest && (dest.gate === 'upper' ? 'A' : 'B') + '#' + padded(dest.rank);
    const Tag = dest ? 'button' : 'div';
    return html`<${Tag} key=${i} class=${'gate-link' + (item.replaced ? ' is-replaced' : '')}
        type=${dest ? 'button' : null} data-jump=${dest ? item.uid : null}
        title=${dest ? [label(dest.gate), badge, target.rec?.name, clock(dest.ms)].join(' · ') : null}
        onClick=${dest ? () => onJump(dest) : null}>
      <span class="gate-link__way">${out ? '→' : item.uid === focus.uid ? '◆' : '←'}</span>
      <span class="gate-link__copy">${dest && html`<span class="gate-link__dest">${badge}</span>`}
        <b>${dest && (out ? t('送给') : t('来自'))}${dest ? ' ' : ''}${target?.rec?.name} · ${item.name}</b><br />${item.text}${item.replaced ? ' · ' + t('同类取最高') : ''}</span>
    <//>`;
  });
  return html`<section class="gate-axes__peek" aria-label=${rec.name}>
    <header><div><small>${label(plan.gate)} · #${padded(focus.rank)} · ${amount(focus.count)} · ${period(focus)}</small><h3>${rec.name}</h3></div>
      <button type="button" data-close onClick=${clear} aria-label=${t('关闭')}>×</button></header>
    <div class="gate-peek__scroll">
      ${focus.count>1 && html`<div class="gate-peek__pace">${t('每隔 0.2 秒出一只')}</div>`}
      ${leader && html`<div class="gate-peek__leader"><b><${Icon} name="crown" />${leader.title}</b> ${leader.text}</div>`}
      <div class="gate-peek__role"><b>${trait?.role}</b> ${trait?.name}</div>
      <p class="gate-peek__action">${trait?.action}</p>
      <p class="gate-peek__relay"><strong>${t('接力')}</strong> ${trait?.relay}</p>
      <div class="gate-peek__stats">${[[t('生命上限'),stat.maxHp],[t('攻击'),stat.atk],[t('防御'),stat.def],[t('法抗'),stat.res],[t('攻速'),stat.aspd]].map(
        ([key,n]) => html`<div key=${key}>${key}<strong>${Math.round(n || 0)}</strong></div>`)}</div>
      ${info && html`<div class="gate-peek__grow"><div>${info.label} +${plan.trained}${info.unit} / ${info.cap}${info.unit}
        <b>${plan.rate ? t('本回合') + ' +' + plan.rate + info.unit : t('已达上限')}</b></div>
        <div class="gate-meter"><div style=${{ width: (plan.trained / info.cap * 100) + '%' }}></div></div>
        <p>${info.condition} · ${t('每个单位每回合一次')}</p>
        ${lastTraining > 0 && html`<p class="gate-peek__last">${t('上回合成长')} · ${info.label} +${lastTraining}${info.unit}</p>`}
      </div>`}
      ${plan.active.length ? html`<div class="gate-peek__tags">${plan.active.map(a=>html`<span key=${a.id}>${a.name}</span>`)}</div>` : null}
      ${links(plan.incoming, false)}${links(plan.outgoing, true)}
      ${!plan.relayed ? html`<p class="gate-peek__hint">${t('没找到合适的接力对象，试试换个位置。')}</p>` : null}
      <button type="button" class="gate-peek__details" onClick=${() => { clear(); onDetails(focus.uid); }}>${t('查看详情')} ↗</button>
    </div>
  </section>`;
}

export function RedGateAxes({ gates, board, getChess, selected, onDetails, strategy, command, editable, onCommand }) {
  const [collapsed, setCollapsed] = useState(false);
  const [picked, choose] = useState(null);
  const [help, showHelp] = useState(false);
  const host = useRef(null);
  const { cards, rows } = gates;
  const { lanes, size } = gateRows(rows);
  const positions = new Map(rows.map(row => [row.uid,row]));
  const byId = new Map(board.filter(p => cards[p.uid]).map(p => {
    const rec = getChess(p.id), plan = cards[p.uid];
    return [p.uid, { rec, plan, position: positions.get(p.uid), trait: rec?.invasionTraitView, golden: p.golden, lastTraining: p.lastTraining }];
  }));
  const focus = picked && positions.get(picked.uid);
  const highlight = focus?.uid ?? selected;
  const source = byId.get(highlight);
  const linked = new Set([...(source?.plan.incoming ?? []), ...(source?.plan.outgoing ?? [])].filter(item=>!item.replaced).map(item=>item.uid));
  const resetFocus = () => { choose(null); showHelp(false); };
  const order = useGateOrder(strategy, command, editable, onCommand, byId, resetFocus);
  const clear = () => { resetFocus(); order.close(); };
  // Follow the placed unit ID, including when two units share a name.
  // Scroll the rail alone so the board and shop stay put.
  const jump = row => {
    choose(row);
    const rail = host.current?.querySelector('.gate-axes__scroll');
    const entry = rail?.querySelector('.gate-axes__entry[data-uid="' + row.uid + '"]');
    if (!entry) return;
    entry.focus({ preventScroll: true });
    const box = entry.getBoundingClientRect(), view = rail.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom) {
      rail.scrollTop += (box.top + box.bottom - view.top - view.bottom) / 2;
    }
  };
  useLayoutEffect(() => {
    if (!picked && !help && !order.open) return undefined;
    const close = ev => { if (!host.current?.contains(ev.target) || ev.key === 'Escape') clear(); };
    const key = ev => { if (ev.key === 'Escape') close(ev); };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [picked,help,order.open]);
  const m = data.get('assets');
  const gateName = gate => gate === 'upper' ? t('上门') : t('下门');
  return html`<aside class=${'gate-axes' + (collapsed ? ' is-folded' : '')} ref=${host} aria-label=${t('红门顺序')}
      onPointerDown=${ev=>ev.stopPropagation()} onWheel=${ev=>ev.stopPropagation()}>
    <div class="gate-axes__head">
      <button type="button" class="gate-axes__toggle" aria-expanded=${!collapsed} title=${t('红门顺序')}
        onClick=${() => {clear();setCollapsed(!collapsed);}}><span class="gate-symbol" aria-hidden="true"></span>
        <b>${t('红门顺序')}</b><span class="gate-count">${total(rows)}</span>
        <${Icon} name=${collapsed ? 'chevronLeft' : 'chevronRight'} /></button>
      ${!collapsed && html`<button type="button" class="gate-axes__help" aria-label=${t('接力规则')}
        aria-expanded=${help} onClick=${()=>{order.close();choose(null);showHelp(!help);}}>?</button>`}
    </div>
    ${!collapsed && html`
      ${order.button}
      <div class="gate-axes__gates">${['upper','lower'].map((gate,i)=>html`<div key=${gate}><span>${i ? 'B' : 'A'}</span>
        ${gateName(gate)}<b>${total(lanes[gate])}</b></div>`)}</div>
      <div class="gate-axes__scroll">
        <div class="gate-axes__grid" style=${{ '--arrivals': Math.max(1,size) }}>
          ${['upper','lower'].map(gate=>html`<div key=${gate} class="gate-axes__lane" aria-label=${label(gate)}>
            ${lanes[gate].map(row=>{
              const card = byId.get(row.uid);
              if (!card?.rec) return null;
              const { plan, rec, golden } = card;
              const affected = !!plan.leader || plan.incoming.some(link => link.leader);
              const title = [label(gate), '#' + row.rank, rec.name, amount(row.count), period(row), card.trait?.role].join(' · ');
              const partner = row.sync && lanes[gate === 'upper' ? 'lower' : 'upper'].find(r => r.ms === row.ms);
              const joint = partner && partner.rank === row.rank;
              const cls = ['gate-axes__entry', card.lastTraining && 'has-trained',joint && 'is-pair',row.sync && 'is-sync',
                affected && 'has-leader', order.aiming && order.enabled(row) && 'can-target',
                order.aiming ? order.chosen(row) && 'is-target' : highlight === row.uid ? 'is-picked' : linked.has(row.uid) && 'is-linked',
                golden && 'is-gold'].filter(Boolean).join(' ');
              return html`<button key=${row.uid} type="button" style=${{gridRow:row.rank}} class=${cls}
                data-uid=${row.uid} data-count=${row.count} aria-label=${title} title=${title} aria-pressed=${order.aiming ? order.chosen(row) : highlight === row.uid}
                disabled=${order.aiming && !order.enabled(row)}
                onClick=${()=>{
                  if (order.aiming) return order.pick(row);
                  order.close();showHelp(false);choose(row.uid===focus?.uid ? null : row);
                }}>
                <span class="gate-rank">${affected && html`<${Icon} name="crown" />`}${padded(row.rank)}</span>
                <span class="gate-stack" aria-hidden="true" style=${{'--layers':row.count-1}}>
                  ${Array.from({length:row.count},(_,i)=>html`<span class=${'gate-layer'+(i ? '' : ' gate-face')} key=${i}
                      style=${{'--depth':i}}>
                    ${!i && html`<${Img} src=${enemyIconUrl(m,plan.enemyKey) || chessAvatarUrl(m,rec)}
                      fallback=${html`<span>${rec.name.slice(0,1)}</span>`} />`}
                  </span>`)}
                  <span class="gate-number">${row.count}</span>
                </span>
                <span class="gate-when"><b>${rec.name}</b><small>${clock(row.ms)}${partner && !joint && html`<span class="gate-sync">=${gate==='upper'?'B':'A'}${padded(partner.rank)}</span>`}${card.lastTraining ? html`<em>↑</em>` : null}</small></span>
              </button>`;
            })}
          </div>`)}
          ${!rows.length && html`<p class="gate-axes__empty">${t('部署怪物后显示顺序')}</p>`}
        </div>
      </div>
      <footer><span>${t('右上角是数量')}</span><span>═ ${t('同时进门')}</span></footer>
      ${order.panel}
      ${focus && source && html`<${GateFocus} key=${focus.uid} focus=${focus} byId=${byId} clear=${clear} onDetails=${onDetails} onJump=${jump} />`}
      ${help && html`<section class="gate-axes__peek">
        <header><h3>${t('接力规则')}</h3><button type="button" data-close onClick=${clear} aria-label=${t('关闭')}>×</button></header>
        <div class="gate-peek__scroll">
          <p>${t('一格怪物算一个单位，在队伍里只排一个号。右上角是怪物数量，时间是第一只进门的时间。同组每隔 0.2 秒出一只。')}</p>
          <p>${t('比如你在 A02，前一个单位是 A01，后一个是 A03，对门同号是 B02。金色时间表示两组同时进门。')}</p>
          <p>${t('主羁绊和小羁绊都亮起时，两边的成员互送加成，还能触发一个已亮起的附加羁绊。先看送出方，再看接收方。')}</p>
          <p>${t('点头像看谁给谁加成。↑ 表示上回合有成长。每个单位每回合最多成长一次。合成通常取最高值，回收改装能把成长相加。卖掉就清零。')}</p>
        </div></section>`}
    `}
  </aside>`;
}
