// Apply the version-specific stat deltas carried by a match or replay before loadout, potential and equipment.
const floors = { maxHp: 1, atk: 0, def: 0, res: 0, aspd: 20, bat: 0.05, blockCnt: 0, cost: 0, respawnTime: 0, spRecovery: 0, moveSpeed: 0 };
const adjustedValue = (key, value, delta) => Math.max(floors[key] ?? -Infinity, value + delta);

export function balancedUnitRecord(record, deltas) {
  if (!record?.stats || !deltas) return record;
  const add = stats => {
    const next = { ...stats };
    for (const [key, delta] of Object.entries(deltas)) {
      if (Number.isFinite(stats[key]) && Number.isFinite(delta)) next[key] = adjustedValue(key, stats[key], delta);
    }
    return next;
  };
  const out = { ...record, stats: add(record.stats) };
  if (record.statsBase) out.statsBase = add(record.statsBase);
  // potDown contains absolute leaves at a lower potential. Keep its native difference from full potential.
  if (record.potDown) {
    out.potDown = {};
    for (const [rank, step] of Object.entries(record.potDown)) {
      const changed = { ...step };
      for (const [path, amount] of Object.entries(step)) {
        const [table, key] = path.split('.');
        if ((table === 'stats' || table === 'statsBase') && Number.isFinite(amount) && Number.isFinite(deltas[key])) {
          changed[path] = adjustedValue(key, amount, deltas[key]);
        }
      }
      out.potDown[rank] = changed;
    }
  }
  return out;
}

export function balancedBackups(backups, changes) {
  if (!backups?.units || !changes || !Object.keys(changes).length) return backups;
  const units = { ...backups.units };
  for (const [id, edits] of Object.entries(changes)) {
    const unit = units[id];
    if (!unit?.forms) continue;
    const forms = { ...unit.forms };
    for (const [key, deltas] of Object.entries(edits)) if (forms[key]) forms[key] = balancedUnitRecord(forms[key], deltas);
    units[id] = { ...unit, forms };
  }
  return { ...backups, units };
}
