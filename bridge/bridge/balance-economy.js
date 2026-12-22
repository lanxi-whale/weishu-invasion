import { readFileSync } from 'node:fs';
import { LOBBY_DEFAULT_VERSION, versionById } from '../game_ops/shared/versions.js';
import { DUEL_ROUNDS } from './duel.js';
import { readBalanceOverrides } from './balance-store.js';
import { balanceForMatch } from './balance-units.js';

const readTable = url => JSON.parse(readFileSync(url, 'utf8'));
export const ALLIANCE_BASE_INCOME_INCREASE = 2;
const coins = (key, label, value) => ({ key, label, value, min: 0, max: Number.MAX_SAFE_INTEGER, step: 1, integer: true, unit: '金币' });

// The ordinary invasion multiplayer table is the editor's reference. Matches keep their own mode,
// version, card and plugin values for every field that has no explicit override.
export function economyBalanceCatalog() {
  const catalog = {};
  const { dir } = versionById(LOBBY_DEFAULT_VERSION);
  for (const [section, root] of [['operatorEconomy', 'game_ops'], ['monsterEconomy', 'game']]) {
    const directory = new URL(`../${root}/data/${dir}`, import.meta.url);
    const config = readTable(new URL('config.json', directory));
    const mode = config.modes.mode_multi_normal;
    const monster = section === 'monsterEconomy';
    const baseCards = Object.values(readTable(new URL('chess.json', directory))).filter(c =>
      c.visible && !c.isGolden && !c.isDiy && !c.isHidden && c.chessId.startsWith('chess_mon_') === monster);
    const upgrades = mode.upgradePrices.map((value, index) => coins(`level${index + 1}`, `${index + 1} 级 → ${index + 2} 级`, value));
    const recruits = Array.from({ length: mode.maxShopLevel }, (_, i) => {
      const tier = i + 1;
      const value = mode.economy?.chessPrice?.[tier]?.normal ?? baseCards.find(c => c.tier === tier)?.price ?? config.economy.chessPrice[tier].normal;
      return coins(`tier${tier}`, `${tier} 阶`, value);
    });
    const incomes = Array.from({ length: DUEL_ROUNDS }, (_, i) => {
      const round = i + 1;
      const native = mode.economy?.income?.[round] ?? config.economy.income[round];
      return coins(`round${round}`, `第 ${round} 回合`, native + (monster ? 0 : ALLIANCE_BASE_INCOME_INCREASE));
    });
    catalog[section] = [
      { id: 'upgrade', name: '商店升级费用', fields: upgrades },
      { id: 'recruit', name: monster ? '各阶怪物招募价格' : '各阶干员招募价格', fields: recruits },
      { id: 'income', name: '每回合基础金币', group: '回合开始时发放，奖励另计', fields: incomes },
    ];
  }
  return catalog;
}

export function campEconomy(config, settings = readBalanceOverrides()) {
  return settings.overrides[config?.monsterOnly === true ? 'monsterEconomy' : 'operatorEconomy'];
}

export function coinOverride(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function discountShopUpgrade(shop, amount) {
  shop.upgradeDiscount = (shop.upgradeDiscount ?? 0) + amount;
  shop.upgradePrice = Math.max(0, shop.upgradePrice - amount);
}

/** Amount a bot keeps for a purchase after rerolling at its current level. */
export function minimumRecruitPrice(match, ps) {
  const gd = ps.gd || match.gd;
  if (!gd.economyBalance?.recruit) return 2;
  const level = ps.shop.level;
  const eligible = match.pool._eligible({ maxTier: level, extra: ps.diyRollEntries(),
    filter: gd.shopCanRollChess && (id => gd.shopCanRollChess(id, level, match.round)) });
  let minimum = Infinity;
  for (const [id] of eligible) {
    minimum = Math.min(minimum, ps.priceOf({ kind: 'chess', id, basePrice: gd.chessPrice(id) }));
    if (minimum === 0) break;
  }
  return minimum;
}

// Resolve edits before an income grant, a purchase, or a shop view. Frozen slots keep their
// identity, and an effect that explicitly set a slot price retains that price.
export function syncMatchEconomy(match, settings = balanceForMatch(match)) {
  const gd = match.gd;
  const previous = gd.economyBalance;
  const next = campEconomy(gd.config, settings);
  if (previous === next) return;
  gd.economyBalance = next;
  for (const ps of match.order) {
    const shop = ps.shop;
    const key = `level${shop.level}`;
    if (previous?.upgrade?.[key] !== next.upgrade?.[key]) {
      shop.upgradePrice = Math.max(0, (ps.gd.upgradeBase(shop.level) ?? 0) - (shop.upgradeDiscount ?? 0));
    }
    for (const slot of shop.slots) {
      if (slot?.kind !== 'chess' || slot.sold || slot.fixedPrice) continue;
      const tier = `tier${ps.gd.tierOf(slot.id)}`;
      if (previous?.recruit?.[tier] !== next.recruit?.[tier]) slot.basePrice = ps.gd.chessPrice(slot.id);
    }
  }
}
