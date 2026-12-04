import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const camp of ['game', 'game_ops']) {
  const { SnapshotBuffer } = await import('../' + camp + '/public/js/render/interp.js');
  const { installFakePixi, fakeViewCtx } = await import('../' + camp + '/test/render/fakepixi.js');
  const { presetCamera } = await import('../' + camp + '/public/js/render/projection.js');
  const { UF } = await import('../' + camp + '/shared/constants.js');
  test(camp + ' transports shield HP and operator weakness counts and clears absent rows', () => {
    const b = new SnapshotBuffer(), units = [[1, 5, 10, 90, 100, 0, 0, UF.SHIELD, 0]];
    b.push({ t: 0, units, shield: [[1, 35.5], [1, Infinity]], weaknessStacks: [[1, 3], [1, 1.5]] });
    b.push({ t: 1, units });
    assert.equal(b.sample(0).get(1).shield, 35.5);
    assert.equal(b.sample(0).get(1).weaknessStacks, 3);
    assert.equal(b.sample(1).get(1).shield, 0);
    assert.equal(b.sample(1).get(1).weaknessStacks, 0);
  });
  test(camp + ' draws a proportional white shield adjoining HP and a red operator stack symbol', async () => {
    const pixi = installFakePixi();
    const { UnitView } = await import('../' + camp + '/public/js/render/units.js');
    const cam = presetCamera('normal', { width: 800, height: 450 });
    const v = new UnitView(fakeViewCtx(pixi.P, { cam: () => cam }), {
      id: 1, side: 'ally', kind: 'op', defId: 'char_x', x: 5, y: 10, maxHp: 100 });
    const draw = (hp, shield, stacks, flags) => {
      v.sync({ x: 5, y: 10, vx: 0, vy: 0, hp, maxHp: 100, flags, anim: 0, sp: 0, spMax: 0, shield, weaknessStacks: stacks }, 0);
      v.update(.02, cam, 0);
    };
    try {
      for (const [hp, shield] of [[50, 20], [100, 50], [45, 180]]) {
        draw(hp, shield, 3, UF.SHIELD);
        assert.equal(v.shieldBar.visible, true);
        assert.equal(v.shieldBar.tint, 0xffffff);
        assert.equal(v.shieldBar.position.x, v.hpFill.position.x + v.hpFill.width);
        assert.equal(v.shieldBar.position.y, v.hpFill.position.y);
        assert.ok(Math.abs(v.shieldBar.width / v.hpFill.width - shield / hp) < 1e-9);
        assert.ok(v.shieldBar.width + v.hpFill.width <= v.hpBg.width);
        assert.match(v.weaknessLabel.text, /3/);
        assert.ok(v.weaknessLabel.visible);
      }
      draw(45, 0, 0, UF.SHIELD);
      assert.ok(v.shieldBar.height < v.hpFill.height);
      assert.equal(v.weaknessLabel.visible, false);
      draw(45, 0, 0, 0);
      assert.equal(v.shieldBar.visible, false);
    } finally { v.destroy(); pixi.restore(); }
  });
}
