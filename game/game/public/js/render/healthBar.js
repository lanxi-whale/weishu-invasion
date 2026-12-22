/** Fit current HP and absorption to one bar, including shields granted at full HP. */
export function healthBarParts(hp, maxHp, shield = 0) {
  const life = Math.max(0, Math.min(hp, maxHp));
  const barrier = Number.isFinite(shield) && shield > 0 ? shield : 0;
  const total = Math.max(1, maxHp, life + barrier);
  return { hp: life / total, shield: barrier / total, total };
}

/** Read an optional snapshot sidecar. Missing rows clear last frame's HUD. */
export function positiveValues(rows, valid = Number.isFinite) {
  const values = new Map();
  if (!Array.isArray(rows)) return values;
  for (const row of rows) {
    if (Array.isArray(row) && valid(row[1]) && row[1] > 0) values.set(row[0], row[1]);
  }
  return values;
}
