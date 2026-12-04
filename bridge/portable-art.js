import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const portable = '4v4-Portable';

function* packLocations(root) {
  yield root;
  yield path.join(root, portable);
  // Windows “Extract All” keeps the archive name as another directory.
  let manifest;
  try { manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return; }
  const compatible = Array.isArray(manifest?.compatibleAssetVersions) ? manifest.compatibleAssetVersions : [];
  const releases = [...new Set([manifest?.version, ...compatible])]
    .filter(version => typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version))
    .map(version => `卫戍协议：侵略v${version}`);
  const parent = path.dirname(root);
  const containers = [root, parent];
  if (releases.some(release => path.basename(parent) === release + '-本体')) containers.push(path.dirname(parent));
  for (const release of releases) {
    for (const dir of containers) yield path.join(dir, release + '-素材', portable);
  }
}

function hasBattleArt(campDir) {
  try {
    if (!statSync(path.join(campDir, 'public/assets/spine')).isDirectory()) return false;
    const manifest = JSON.parse(readFileSync(path.join(campDir, 'data/local-assets.json'), 'utf8'));
    const atlas = manifest.groups?.['map/autochess']?.TX_autochessi_D?.path;
    if (typeof atlas !== 'string' || !atlas.startsWith('/assets/local/') || atlas.includes('..') || atlas.includes('\\')) return false;
    return statSync(path.join(campDir, 'public', atlas)).isFile();
  } catch { return false; }
}

/** Locate one camp's extracted optional ZIP without moving files or mounting another installation's code. */
export function findPortableArt(root, camp) {
  for (const dir of packLocations(path.resolve(root))) {
    const campDir = path.join(dir, camp);
    if (hasBattleArt(campDir)) return campDir;
  }
  return null;
}
