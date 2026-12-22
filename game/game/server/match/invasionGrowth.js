const REVISION = 'invasion-v2';
const pieceKey = (seat, uid) => JSON.stringify([seat, uid]);

/** Ordinary and promoted monster cards refer to the same rules by their base enemy id. */
export function invasionTraitOf(gd, chessId) {
  if (!gd?.config?.monsterOnly) return null;
  const record = gd.chess(chessId);
  if (!record) return null;
  const species = String(record.baseId ?? chessId).replace(/^chess_mon_/, '').replace(/_b$/, '');
  return gd.raw?.invasionDesign?.traits?.[species] ?? null;
}

export function invasionGrowthPoints(piece, trait) {
  const cap = trait?.growth?.thresholds?.at(-1);
  if (!Number.isSafeInteger(cap) || cap <= 0 || !Number.isSafeInteger(piece?.invasionGrowth)) return 0;
  return Math.max(0, Math.min(cap, piece.invasionGrowth));
}

/** Lock the source cards that actually sent this wave, independent of previews and later board changes. */
export function lockInvasionGrowthWave(match, spawns) {
  if (!match.gd?.config?.monsterOnly || match._invasionGrowthWave?.round === match.round) return;
  const eligible = new Map();
  for (const spawn of spawns) {
    const meta = spawn?.invasionBonds;
    const uid = meta?.sourceUid;
    const seat = meta?.seat;
    const trait = meta?.trait;
    if (meta?.version !== REVISION || meta.offspring || typeof seat !== 'string' || spawn.sourcePlayerId !== seat
      || !Number.isSafeInteger(uid) || uid <= 0 || typeof trait?.id !== 'string' || !trait.growth?.thresholds?.length) continue;
    eligible.set(pieceKey(seat, uid), trait.id);
  }
  match._invasionGrowthWave = { round: match.round, eligible, awarded: new Set() };
}

/** Apply evidence from the server's completed normal and joint battles once per source chess per wave. */
export function creditInvasionGrowth(match, credits) {
  if (match.disposed || match.ended || !['COMBAT', 'UNITE'].includes(match.phase) || !Array.isArray(credits)) return;
  const wave = match._invasionGrowthWave;
  if (!wave || wave.round !== match.round) return;
  for (const proof of credits) {
    const { seat, uid, traitId } = proof ?? {};
    if (typeof seat !== 'string' || typeof traitId !== 'string' || !Number.isSafeInteger(uid)) continue;
    const key = pieceKey(seat, uid);
    if (wave.awarded.has(key) || wave.eligible.get(key) !== traitId) continue;
    const player = match.players.get(seat);
    if (!player?.alive) continue;
    const piece = player.find(uid)?.piece;
    if (piece?.kind !== 'chess' || piece.uid !== uid) continue;
    const trait = invasionTraitOf(player.gd, piece.id);
    const cap = trait?.growth?.thresholds?.at(-1);
    if (trait?.id !== traitId || !Number.isSafeInteger(cap)) continue;
    const points = invasionGrowthPoints(piece, trait);
    if (points >= cap) continue;
    piece.invasionGrowth = points + 1;
    wave.awarded.add(key);
    player.dirty();
  }
}
