// 体積が既知の形の点群(詳細設計 §11.13)。点の置き方と組み立ての確かめ。
import { describe, expect, it } from 'vitest';
import { POLYGON_HALF, SHAPE_SPACING, boxScene, coneScene, junkScene, nodeContains, shapeCloud, IDENTITY, type ShapeScene } from '../../e2e/fake-ivion/shapes.ts';

function ground(scene: ShapeScene): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < scene.points.length; i += 3) if (scene.points[i + 2] === 0) out.push([scene.points[i]!, scene.points[i + 1]!]);
  return out;
}

describe('UT-930 既知の形の点は 0.05 m 間隔で格子の線から半間隔ずれ、地面が頂点の外まである', () => {
  it.each([
    ['箱', () => boxScene(0)],
    ['円錐', () => coneScene(1)],
    ['逆さの円錐', () => coneScene(-1)],
  ] as const)('%s', { timeout: 60_000 }, (_n, make) => {
    const scene = make();
    const g = ground(scene);
    // 形の外の 1 m × 10 m の帯に 4,000 点(1 m² に 400 点)。
    expect(g.filter(([x, y]) => x >= 10.5 && x < 11.5 && y >= -5 && y < 5)).toHaveLength(4000);
    let off = 0;
    let maxX = -Infinity;
    for (const [x, y] of g) {
      maxX = Math.max(maxX, x);
      for (const v of [x, y]) {
        const r = ((v % SHAPE_SPACING) + SHAPE_SPACING) % SHAPE_SPACING;
        if (Math.abs(r - SHAPE_SPACING / 2) > 1e-9) off++;
      }
    }
    expect(off).toBe(0);
    // 地面は頂点(形の外 2 m)の円(0.3 m)より外まである。
    expect(maxX).toBeGreaterThan(POLYGON_HALF + 0.3);
    for (const [x, y] of scene.polygon) expect(Math.max(Math.abs(x), Math.abs(y))).toBe(POLYGON_HALF);
    // 同じ種で 2 回作ると同じ点。
    expect(make().points).toEqual(scene.points);
  });

  it('段に振った点はそのノードの箱に入り、非表示の点の印が付く', () => {
    const scene = junkScene();
    const sc = shapeCloud(scene, IDENTITY, { proxies: ['r0'] });
    expect(sc.nodes.get('r')).toBeGreaterThan(0);
    expect(scene.hidden).not.toBeNull();
    expect(nodeContains(sc.rootBox, 'r', [0, 0, 0])).toBe(true);
    expect(sc.cloud.visibilityMetadata).not.toBeNull();
  });
});
