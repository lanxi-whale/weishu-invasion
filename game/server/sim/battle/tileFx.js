// Persistent turn effects are part of a field's render state. The gameplay records stay with their own effects.
const active = new WeakMap();

export function placeTileFx(battle, key, kind, x, y, radius, duration) {
  if (!(duration > 0) || battle.finished || !battle.grid.inRect(y, x)) return;
  let state = active.get(battle);
  if (!state) active.set(battle, state = { byKey: new Map(), nextId: 0 });
  const previous = key != null && state.byKey.get(key);
  const id = previous?.[0] ?? ++state.nextId;
  const start = previous?.[2] === x && previous[3] === y && previous[6] > battle.time ? previous[5] : battle.time;
  const row = [id, kind, x, y, radius, start, battle.time + duration];
  state.byKey.set(key ?? id, row);
}

export function removeTileFx(battle, key) {
  active.get(battle)?.byKey.delete(key);
}

export function snapshotTileFx(battle) {
  if (battle.finished) { active.delete(battle); return []; }
  const state = active.get(battle);
  if (!state) return [];
  const rows = [];
  for (const [key, row] of state.byKey) {
    if (row[6] > battle.time + 1e-9) rows.push(row);
    else state.byKey.delete(key);
  }
  return rows;
}
