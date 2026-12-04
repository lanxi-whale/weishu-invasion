import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findPortableArt } from './portable-art.js';

// The two /healthz build tags cover the game clients. The launcher also needs to
// distinguish processes that loaded different 4v4 rules or Studio handlers.
const sources = [
  'package.json', 'start.js', 'bridge/*.js', 'data/invasion-design-v2.json',
  'game_ops/public/studio/**/*.{html,css,js}', 'game_ops/public/i18n/*.json',
  'game_ops/server/index.js', 'game_ops/server/studio/**/*.js',
  'game/server/match/**/*.js', 'game_ops/server/match/**/*.js',
  'game/server/sim/**/*.js', 'game_ops/server/sim/**/*.js',
];

export function computeServerBuild(root = fileURLToPath(new URL('../', import.meta.url))) {
  const hash = createHash('sha256');
  hash.update(process.env.SP_INVASION_RULES || 'invasion-v2').update('\0');
  for (const file of globSync(sources, { cwd: root }).sort()) {
    hash.update(file).update('\0').update(readFileSync(path.join(root, file))).update('\0');
  }
  // A second launch after installing the optional ZIP must open a server that mounted those files.
  for (const camp of ['game_ops', 'game']) {
    const dir = findPortableArt(root, camp);
    if (dir) hash.update(camp).update('\0').update(path.relative(root, dir)).update('\0')
      .update(readFileSync(path.join(dir, 'data/local-assets.json'))).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}
