/** A monster card can field a native elite variant or a stronger copy of its original enemy. */
export function enemyKeyOfChess(chessId, gd = null) {
  const id = String(chessId || '');
  if (!id.startsWith('chess_mon_')) return null;
  const base = id.slice('chess_mon_'.length).replace(/_b$/, '');
  const assets = gd?.chess?.(id)?.assets;
  const variant = assets?.avatar;
  if (id.endsWith('_b') && typeof variant === 'string' && variant.startsWith(base + '_') && gd.enemy?.(variant)) return variant;
  return assets?.spine || base;
}
