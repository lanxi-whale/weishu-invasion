import { boardToUnity } from '../vfx/math.js';

const POLLUTION_PREFAB = 'enemy_nhpbr_attack_range';
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const LOOK = {
  invasionCamera: [0xff69ac, 0xffb5db],
  originiumPollution: [0x6a4931, 0xe6b76b],
  burning: [0xfa602c, 0xffbd62],
  tide: [0x268ac9, 0x83dfff],
  poison: [0x75bb2f, 0xe4f997],
  invasionSnow: [0x7fcbff, 0xf3faff],
  invasionElectric: [0xf2c234, 0xfff3ac],
  invasionBuoy: [0x28b2ab, 0xdbfff2],
  invasionDock: [0x446cc3, 0xc2ddff],
  invasionCalibration: [0x3d91e8, 0xa7e9ff],
  invasionBuddingNest: [0xa59946, 0xf7e48b],
  vineRelay: [0x648f34, 0xcbe381],
};

const square = d => [[-d, -d], [d, -d], [d, d], [-d, d]];
const outline = square(0.485);
const inset = square(0.395);
const glyphs = {
  originiumPollution: [[[-.4, -.1], [-.12, -.35], [.23, -.07], [.36, .22]], [[-.31, .3], [-.12, .2], [.02, .38]]],
  burning: [[[-.3, .16], [-.14, -.19], [-.02, .02], [.14, -.27], [.27, .18]]],
  tide: [[[-.33, -.02], [-.17, -.13], [.07, -.02], [.22, -.12], [.34, -.02]], [[-.33, .18], [-.17, .07], [.07, .18], [.22, .08], [.34, .18]]],
  poison: [[[-.22, .25], [-.11, -.17], [.17, -.26], [.29, .14], [-.22, .25]]],
  invasionSnow: [[[-.26, 0], [.26, 0]], [[0, -.29], [0, .29]], [[-.21, -.22], [.21, .22]]],
  invasionElectric: [[[-.3, -.29], [.07, -.1], [-.02, .07], [.3, .28]]],
  invasionBuoy: [[[0, -.29], [.25, .02], [0, .28], [-.25, .02], [0, -.29]]],
  invasionDock: [[[-.26, -.29], [-.26, .29]], [[.26, -.29], [.26, .29]], [[-.26, 0], [.26, 0]]],
  invasionCalibration: [[[-.3, 0], [-.16, 0]], [[.16, 0], [.3, 0]], [[0, -.3], [0, -.16]], [[0, .16], [0, .3]]],
  invasionBuddingNest: [[[-.29, -.22], [0, -.3], [.29, -.22], [.32, .14], [0, .29], [-.32, .14], [-.29, -.22]]],
  vineRelay: [[[-.22, -.28], [-.12, -.06], [.19, .04], [.04, .27]]],
};

function activeTiles(areas, time, rect) {
  const result = new Map();
  for (const [, sourceKind, x, y, radius, start, until] of areas) {
    const kind = sourceKind === 'invasionInfection' ? 'originiumPollution' : sourceKind;
    if (!Object.hasOwn(LOOK, kind) || time < start || time >= until) continue;
    for (let row = Math.max(rect.r0, y - radius); row <= Math.min(rect.r1, y + radius); row++) {
      const reach = radius - Math.abs(row - y);
      for (let col = Math.max(rect.c0, x - reach); col <= Math.min(rect.c1, x + reach); col++) {
        const key = `${col}:${row}`;
        let tile = result.get(key);
        if (!tile) result.set(key, tile = { col, row, looks: new Map() });
        const old = tile.looks.get(kind);
        tile.looks.set(kind, old ? { start: Math.min(old.start, start), until: Math.max(old.until, until) } : { start, until });
      }
    }
  }
  return result;
}

function polygon(g, color, alpha, project, points, height = 0) {
  g.lineStyle(0);
  g.beginFill(color, alpha);
  g.drawPolygon(points.flatMap(([x, y]) => project(x, y, height)));
  g.endFill();
}

function line(g, color, alpha, width, project, points) {
  g.lineStyle(width, color, alpha);
  let [x, y] = project(...points[0]);
  g.moveTo(x, y);
  for (let i = 1; i < points.length; i++) {
    [x, y] = project(...points[i]);
    g.lineTo(x, y);
  }
}

/** Persistent battle-clock effects, shared by official battles and the balance lab. */
export class BattleTileFx {
  constructor(fx, official) {
    this.fx = fx;
    this.official = official;
    this.cells = new Map();
  }

  sync(areas, time) {
    if (!areas.length) { this.clear(); return; }
    const { ctx, P } = this.fx;
    const rect = ctx.fieldRect();
    if (!rect) { this.clear(); return; }
    const active = activeTiles(areas, time, rect);
    for (const [key, cell] of this.cells) {
      if (!active.has(key)) {
        cell.native?.kill();
        cell.gfx?.destroy();
        this.cells.delete(key);
      }
    }
    const cam = ctx.cam();
    const point = {};
    for (const [key, tile] of active) {
      const { col, row, looks } = tile;
      let cell = this.cells.get(key);
      if (!cell) this.cells.set(key, cell = { native: null, gfx: null });
      const z = ctx.heightAt(row, col);
      const pollution = looks.get('originiumPollution');
      if (pollution && this.official.active) {
        if (cell.native && !cell.native.alive) cell.native = null;
        if (!cell.native) {
          cell.native = this.official.spawn(POLLUTION_PREFAB, { pos: boardToUnity(col, row, z), groundZ: z, scale: .25 },
            { loop: true, skip: Math.max(0, time - pollution.start) });
        }
        if (cell.native?.effect) looks.delete('originiumPollution');
      } else if (cell.native) {
        cell.native.kill();
        cell.native = null;
      }
      if (!looks.size) {
        if (cell.gfx) { cell.gfx.destroy(); cell.gfx = null; }
        continue;
      }
      if (!cell.gfx) {
        cell.gfx = new P.Graphics();
        cell.gfx.blendMode = P.BLEND_MODES.ADD;
      }
      const g = cell.gfx;
      g.clear();
      this.fx._onGround(g, row, z);
      const project = (x, y, height = 0) => {
        cam.project(col + x, row + y, z + .025 + height, point);
        return [point.x, point.y];
      };
      const fillAlpha = .19 / Math.sqrt(looks.size);
      for (const [kind, area] of looks) {
        const [fill, edge] = LOOK[kind];
        const pulse = .9 + .1 * Math.sin((time - area.start) * 4);
        const strength = pulse * Math.min(1, Math.max(.28, (area.until - time) * 4));
        if (kind === 'invasionCamera') {
          this.camera(g, active, tile, project, fill, edge, strength);
        } else {
          polygon(g, fill, fillAlpha * strength, project, inset);
          line(g, edge, .46 * strength, 1.2, project, [...inset, inset[0]]);
          for (const glyph of glyphs[kind]) line(g, edge, .74 * strength, 1.4, project, glyph);
        }
      }
    }
  }

  camera(g, active, tile, project, fill, edge, strength) {
    polygon(g, fill, .32 * strength, project, outline);
    for (let i = 0; i < outline.length; i++) {
      const [dc, dr] = SIDES[i];
      const [cx, cy] = [tile.col + dc, tile.row + dr];
      const neighbor = active.get(`${cx}:${cy}`)?.looks.has('invasionCamera');
      // Adjacent tops of the same height share one light curtain. Raised tiles keep their own lip.
      if (i >= 2 && neighbor && this.fx.ctx.heightAt(tile.row, tile.col) === this.fx.ctx.heightAt(cy, cx)) continue;
      const a = outline[i], b = outline[(i + 1) % outline.length];
      line(g, fill, .28 * strength, 5, project, [a, b]);
      line(g, edge, .88 * strength, 1.8, project, [a, b]);
      for (let strip = 0; strip < 7; strip++) {
        const base = strip / 7;
        const bottom = .62 * base, top = .62 * (strip + 1) / 7;
        const glow = .36 * strength * (1 - base) ** 2.6;
        g.lineStyle(0);
        g.beginFill(edge, glow);
        g.drawPolygon([...project(...a, bottom), ...project(...b, bottom), ...project(...b, top), ...project(...a, top)]);
        g.endFill();
      }
    }
  }

  clear() {
    for (const { gfx, native } of this.cells.values()) {
      native?.kill();
      gfx?.destroy();
    }
    this.cells.clear();
  }
}
