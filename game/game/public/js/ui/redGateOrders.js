// Both drag commands and the rail use the exact options sent by the server.
import { useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon } from './components.js';
import { commandSelection, commandStatus, commandTargets } from './bandCommand.js';
import { t } from '../../../shared/i18n.js';

function price(c) {
  if (c.reselect) return t('免费重选');
  return c.cost ? t('{n}资金', { n:c.cost }) : t('免费');
}

function status(s, c) {
  if (!s.active || !c) return t('被动');
  if (c.reason === 'used') return t('已用');
  if (c.reason === 'locked') return commandStatus(c);
  if (c.reason === 'funds' || c.reason === 'targets') return commandStatus(c);
  return t('主动') + ' · ' + price(c);
}

function targetLabel(uid, byId) {
  const card = byId.get(uid);
  if (!card?.position) return '';
  const { gate, rank } = card.position;
  return (gate === 'upper' ? 'A' : 'B') + String(rank).padStart(2,'0') + ' ' + card.rec.name;
}

function targetText(c, target, first, byId) {
  if (target?.gate) return target.gate === 'upper' ? t('上门') : t('下门');
  if (target?.uid != null) return targetLabel(target.uid,byId) +
    (target.otherUid != null ? ' → ' + targetLabel(target.otherUid,byId) : '');
  if (c.targetType === 'gate') return t('点选目标红门下的任意一组');
  if (c.targetType === 'pair') return first == null ? t('先点领队，再点同门靠后的一组')
    : targetLabel(first,byId) + ' → ' + t('再点要拉过来的那组');
  return t('点选红门轴上亮起的一组');
}

export function useGateOrder(strategy, command, editable, onCommand, byId, resetFocus) {
  const [opened, show] = useState(false);
  const [choice, select] = useState(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const s = strategy?.unitOrder ? strategy : null;
  const c = command?.unitOrder && command.kind === s?.kind ? command : null;
  const open = !!s && opened;
  const aiming = open && !!c && !c.reason && editable && !!onCommand;
  const close = () => { show(false); select(null); };

  // Validate again on each snapshot. Selling, promoting or moving a piece
  // during selection must never send a stale UID or submit the other gate.
  const pair = c?.targetType === 'pair';
  const first = aiming && pair && c.eligiblePairs.some(p => p.uid === choice?.uid) ? choice.uid : null;
  const options = aiming ? commandTargets(c, first) : [];
  const target = !aiming ? c?.target : pair
    ? c.eligiblePairs.find(p => p.uid === first && p.otherUid === choice?.otherUid)
    : options.find(o => o.gate ? o.gate === choice?.gate : o.uid === choice?.uid);
  const optionFor = row => options.find(o => o.gate ? o.gate === row.gate : o.uid === row.uid);
  const chosen = row => row.uid === first || row.uid === target?.uid || row.uid === target?.otherUid || row.gate === target?.gate;
  const enabled = row => !busy && (row.uid === first || !!optionFor(row));
  function pick(row) {
    if (!enabled(row)) return;
    if (chosen(row)) return select(null);
    const next = commandSelection(c, optionFor(row), first);
    if (next) select(next.target || { uid:next.pendingUid });
  }
  async function submit() {
    if (!aiming || !target || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      if (await onCommand(c.effectId,target)) close();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const type = s?.active ? t('主动') : t('被动');
  const button = s && html`<button type="button" class="gate-leader__open" aria-expanded=${open}
      onClick=${() => { resetFocus(); select(null); show(!open); }}>
    <${Icon} name="crown" /><b>${s.title}</b><span>${status(s,c)}</span>
    <${Icon} name=${open ? 'chevronRight' : 'chevronLeft'} />
  </button>`;
  const panel = open && html`<section class="gate-axes__peek gate-leader" aria-label=${s.title}>
    <header><div><small>${type} · ${s.role}${s.active && ' · ' + t('每回合一次')}</small><h3>${s.title}</h3></div>
      <button type="button" data-close onClick=${close} aria-label=${t('关闭')}>×</button></header>
    <div class="gate-peek__scroll">
      <p>${s.desc}</p>
      <p class="gate-leader__tip"><b>${t('用法')}</b> ${s.tip}</p>
      ${c?.reselect && html`<p>${t('原目标已失效，可免费重选。')}</p>`}
    </div>
    ${c && html`<div class="gate-leader__actions">
      <div class="gate-leader__target" aria-live="polite">
        ${target || aiming ? targetText(c,target,first,byId) : c.reason ? commandStatus(c) : t('当前阶段无法进行该操作')}
      </div>
      ${aiming && html`<button type="button" class="gate-leader__confirm" disabled=${!target || busy}
        onClick=${submit}>${t('确认使用')} · ${price(c)}</button>`}
    </div>`}
  </section>`;
  return { button, panel, open, close, aiming, chosen, enabled, pick };
}
