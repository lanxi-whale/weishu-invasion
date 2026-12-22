import { sendJson, setSecurityHeaders, splitUrl } from '../game/server/http/common.js';
import { GameData } from '../game/server/match/gamedata.js';
import { versionSlug } from '../game/shared/versions.js';
import { readBalanceOverrides } from './balance-store.js';
import { allianceBondView } from './balance-alliance-bonds.js';
import { balancedInvasionBond } from './balance-invasion-bonds.js';

export function invasionReportOf(raw, overrides = {}) {
  const data = new GameData(raw, 'mode_multi_normal');
  const bonds = new Map(data.bondIds.filter(id => id.startsWith('mon_')).map(id => {
    const record = balancedInvasionBond(data.bond(id), overrides[id]);
    const { bondId, name, identifier, activeCount, thresholds, desc, stages } = record;
    const kind = record.monTier ?? id.split('_', 3)[1];
    return [id, { bondId, name, identifier, activeCount, thresholds, desc, kind, ...(stages && { stages }), monsters: [] }];
  }));
  for (const id of data.visibleChess) {
    if (!id.startsWith('chess_mon_')) continue;
    const { chessId, name, tier, shopSortId, assets, trait, invasionTraitView, bonds: membership } = data.chess(id);
    const monster = { chessId, name, tier, shopSortId, iconKey: assets?.avatar,
      ...(invasionTraitView && { nativeAbility: trait?.desc ?? '', trait: invasionTraitView }) };
    for (const bondId of new Set(membership)) bonds.get(bondId)?.monsters.push(monster);
  }
  return [...bonds.values()];
}

function allianceReportOf(raw, overrides) {
  const view = allianceBondView(raw, overrides);
  return Object.fromEntries(Object.entries(view || {}).map(([id, { description, thresholds, maxCount }]) => [id, {
    descRaw: description, activeCount: thresholds[0], thresholds, ...(maxCount == null ? {} : { maxCount }),
  }]));
}

export function createInvasionReportHandler(monsterVersions, operatorVersions = monsterVersions) {
  const sources = new Map();
  for (const [camp, versions] of [['invasion', monsterVersions], ['alliance', operatorVersions]]) {
    for (const id of versions.ids) {
      sources.set('/data/' + camp + '-report-' + versionSlug(versions.entry(id)) + '.json', { camp, versions, id });
    }
  }
  const reports = new Map();
  return (req, res) => {
    const path = splitUrl(req.url)?.rawPath ?? '';
    if (!/^\/data\/(?:invasion|alliance)-report-[A-Za-z0-9_-]+\.json$/.test(path)) return false;
    const source = sources.get(path);
    setSecurityHeaders(res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendJson(req, res, 405, { error: 'Method not allowed' });
    } else {
      const { revision, overrides } = readBalanceOverrides();
      if (source && reports.get(path)?.revision !== revision) {
        const raw = source.versions.data(source.id);
        if (raw) {
          const bonds = source.camp === 'alliance' ? allianceReportOf(raw, overrides.allianceBonds) : invasionReportOf(raw, overrides.invasionBonds);
          const etag = '"' + [revision, raw.invasionDesign?.revision].filter(Boolean).join('-') + '"';
          reports.set(path, { revision, bonds, etag });
        }
      }
      const report = reports.get(path);
      if (report && (source.camp === 'alliance' || report.bonds.length)) {
        const { etag } = report;
        res.setHeader('ETag', etag);
        if (req.headers['if-none-match'] === etag) res.writeHead(304, { 'Cache-Control': 'no-store' }).end();
        else sendJson(req, res, 200, report.bonds);
      } else {
        sendJson(req, res, 404, { error: 'Report unavailable' });
      }
    }
    return true;
  };
}
