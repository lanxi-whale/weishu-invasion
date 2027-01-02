import { invasionBondSetting, invasionEffectSnapshot, monsterUnitRules as rules } from '../../../bridge/balance-invasion-bonds.js';
import { tierFor } from './bondsMeta.js';
import { invasionTraitOf } from './invasionGrowth.js';

export const monsterCountBondIds = Object.freeze(Object.keys(rules.bonds));
export const monsterSpawnInterval = rules.spawnInterval;

export function specialMonsterStatMultiplier(tier) {
  return rules.special.statMultipliers[tier - 1] ?? 1;
}

export function sizeMonsterLineup(lineup, gd = null, overrides = gd?.invasionBondOverrides) {
  const design = gd?.raw?.invasionDesign;
  const byPlayer = new Map();
  const records = lineup.map((unit) => {
    const record = gd?.chess(unit.chessId);
    const star = record?.isGolden || /_b$/.test(unit.chessId) ? 2 : 1;
    const normalCount = rules.baseCountByTier[record?.tier]?.[star] ?? rules.baseCountByStar[star];
    const slug = design ? 'mon_v2_slug' : 'mon_main_slug';
    const pompeiiExtra = design?.ruleset !== 'red-gates' && unit.strategy === 'pompeii' && record?.bonds?.includes(slug) ? 1 : 0;
    const baseCount = normalCount + pompeiiExtra;
    const baseId = record?.baseId ?? String(unit.chessId).replace(/_b$/, '');
    const species = design ? baseId.replace(/^chess_mon_/, '') : baseId;
    const bonds = (record?.bonds ?? []).filter(id => id.startsWith('mon_') && !unit.disabledPoolBonds?.includes(id));
    const player = unit.sourcePlayerId ?? null;
    if (!byPlayer.has(player)) byPlayer.set(player, new Map());
    const members = byPlayer.get(player);
    for (const id of bonds) {
      if (!members.has(id)) members.set(id, new Set());
      members.get(id).add(species);
    }
    return { unit, star, baseCount, bonds, members, species, monsterTier: record?.tier };
  });
  return records.map(({ unit, star, baseCount, bonds, members, species, monsterTier }) => {
    let count = baseCount + (unit.extraMembers || 0);
    const tiers = {};
    const values = {};
    for (const id of bonds) {
      if (gd?.battleInactiveBonds?.has(id)) continue;
      const distinct = members.get(id).size;
      const bond = gd?.bond?.(id, overrides);
      const tier = bond ? tierFor(bond, distinct) : 0;
      if (!tier) continue;
      tiers[id] = tier;
      const patch = overrides?.[id];
      const effect = invasionEffectSnapshot(id, tier, patch);
      if (effect) values[id] = effect;
      const countBonus = rules.bonds[id]?.[tier - 1];
      if (countBonus) count += invasionBondSetting(id, 'extraPerUnit' + tier, patch) ?? countBonus.extraPerUnit;
    }
    const invasionBonds = { tiers, members: bonds, species, seat: unit.sourcePlayerId ?? null,
      gate: unit.gateIndex === 1 ? 'lower' : 'upper' };
    if (Object.keys(values).length) invasionBonds.values = values;
    if (design) {
      const trait = invasionTraitOf(gd, unit.chessId);
      if (trait) {
        const thresholds = trait.growth?.thresholds;
        if (trait.lesson) {
          const { stat, cap } = trait.lesson;
          const trained = unit.training?.[stat];
          const active = Object.keys(tiers).map(id => design.bonds[id]).filter(Boolean)
            .map(b => ({ type: b.kind, id: b.id.slice('mon_v2_'.length), name: b.name }));
          Object.assign(invasionBonds, { ruleset: design.ruleset, active,
            trained: Number.isFinite(trained) ? Math.max(0, Math.min(cap, trained)) : 0 });
        }
        const growthPoints = thresholds && Number.isSafeInteger(unit.growthPoints)
          ? Math.max(0, Math.min(thresholds.at(-1), unit.growthPoints)) : 0;
        Object.assign(invasionBonds, {
          version: design.version, revision: design.revision, sourceUid: unit.uid, star, ...(trait.lesson ? {} : { growthPoints }),
          trait: { id: trait.id, name: trait.name, ...(trait.lesson && {
            role: trait.role, lesson: trait.lesson, relay: trait.relay, skill: trait.skill,
          }), ...(thresholds ? { growth: { thresholds } } : {}) },
        });
      }
    }
    const special = tiers.mon_minor_special;
    if (special) {
      const patch = overrides?.mon_minor_special;
      const coins = invasionBondSetting('mon_minor_special', 'coins' + monsterTier, patch) ?? rules.special.coinsByTier[monsterTier];
      if (coins > 0) invasionBonds.specialCoins = coins;
      const multiplier = invasionBondSetting('mon_minor_special', 'statMultiplier' + special, patch);
      if (Number.isFinite(multiplier)) invasionBonds.specialStatMultiplier = multiplier;
    }
    return { ...unit, star, count, invasionBonds };
  });
}
