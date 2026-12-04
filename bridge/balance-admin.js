import { balanceError, createBalanceStore, isRecord } from './balance-store.js';
import { unitBalanceCatalog } from './balance-units.js';
import { allianceBondBalanceCatalog } from './balance-alliance-bonds.js';
import { invasionBondBalanceCatalog } from './balance-invasion-bonds.js';
import { economyBalanceCatalog } from './balance-economy.js';

import { validBalanceTemplate } from '../game_ops/shared/balanceDescription.js';

function validatedEdit(entry, previous, changes) {
  if (!isRecord(changes) || !Object.keys(changes).length) throw balanceError('请至少修改一项数值。');
  const next = { ...previous };
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'descriptionTemplate' && entry.descriptionTemplate) {
      if (value === null || value === entry.descriptionTemplate) delete next[key];
      else if (validBalanceTemplate(value, entry.fields)) next[key] = value;
      else throw balanceError('请填写羁绊说明，使用本条目的数值字段。');
      continue;
    }
    const field = entry.fields.find(f => f.key === key);
    if (!field) throw balanceError('找不到该属性。');
    if (value === null) { delete next[key]; continue; } // restore the native value in every applicable game version
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER || value < field.min || value > field.max) {
      throw balanceError(field.label + '超出允许的范围。');
    }
    if (field.integer && !Number.isSafeInteger(value)) throw balanceError(field.label + '需要填写整数。');
    if (field.step) {
      const ticks = (value - (field.min ?? 0)) / field.step;
      const tolerance = Math.max(1e-7, 2 * Number.EPSILON * Math.abs(ticks));
      if (Math.abs(ticks - Math.round(ticks)) > tolerance) throw balanceError(field.label + '的步长为 ' + field.step + '。');
    }
    next[key] = value;
  }
  const effective = key => next[key] ?? entry.fields.find(f => f.key === key)?.value;
  const thresholds = entry.fields.filter(f => /^threshold\d+$/.test(f.key)).map(f => effective(f.key));
  if (thresholds.some((v, i) => i > 0 && v <= thresholds[i - 1])) throw balanceError('高档羁绊的激活门槛必须高于前一档。');
  if (effective('maxCount') < thresholds[0]) throw balanceError('激活人数上限必须大于或等于一档门槛。');
  return next;
}

export function createBalanceAdmin(store = createBalanceStore(), { revised = false } = {}) {
  let catalog;
  function getCatalog() {
    catalog ??= { ...unitBalanceCatalog(), allianceBonds: allianceBondBalanceCatalog(), invasionBonds: invasionBondBalanceCatalog({ revised }), ...economyBalanceCatalog() };
    return catalog;
  }
  function save({ revision, section, id, changes } = {}) {
    const current = store.read();
    if (current.revision !== revision) throw balanceError('服务器配置已更新，请先重新载入。', 'BALANCE_CONFLICT');
    const sections = getCatalog();
    const entry = Object.hasOwn(sections, section) && sections[section].find(item => item.id === id);
    if (!entry) throw balanceError('找不到该条目。');
    const records = { ...current.overrides[section] };
    const record = validatedEdit(entry, records[id], changes);
    if (Object.keys(record).length) records[id] = record;
    else delete records[id];
    return store.save({ ...current.overrides, [section]: records }, revision);
  }
  function read() {
    const snapshot = store.read();
    const catalog = getCatalog();
    const available = new Set(catalog.invasionBonds.map(b => b.id));
    const archivedInvasionBonds = revised ? Object.keys(snapshot.overrides.invasionBonds ?? {})
      .filter(id => !available.has(id)) : [];
    return { catalog, ...snapshot, ...(archivedInvasionBonds.length && { archivedInvasionBonds }) };
  }
  return { revised, read, readOverrides: () => store.read(), save };
}
