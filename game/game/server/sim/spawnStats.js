// The immutable preparation attributes that follow one monster through 联防.
const PREPARATION = ['maxHp', 'atk', 'def', 'res', 'aspd', 'bat', 'moveSpeed', 'hpRecoveryPerSec'];
const KEYS = [...PREPARATION, 'rangeRadius', 'massLevel', 'blockCnt', 'tauntLevel', 'epResistance', 'epDamageResistance'];

// Select only the attributes that cross camps by default. Other stats come from the actual battle enemy, including
// an elite with its own range, and travel only when the administrator edited them.
export function preparationStats(stats) {
  return Object.fromEntries(PREPARATION.filter(k => Number.isFinite(stats?.[k])).map(k => [k, stats[k]]));
}

export function spawnStats(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of KEYS) {
    const n = value[key];
    if (!Number.isFinite(n)) continue;
    if (key === 'blockCnt' && (!Number.isInteger(n) || n < 1)) continue;
    if (['maxHp', 'aspd', 'bat'].includes(key) && n <= 0) continue;
    if (n < 0 && key !== 'tauntLevel' && key !== 'hpRecoveryPerSec') continue;
    out[key] = n;
  }
  return Object.keys(out).length ? out : null;
}

export function sameSpawnStats(a, b) {
  const x = spawnStats(a), y = spawnStats(b);
  return KEYS.every((key) => x?.[key] === y?.[key]);
}
