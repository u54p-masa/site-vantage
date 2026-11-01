// renderer/map/site-map-plan.ts(詳細設計 §2.9・§4.24。test-unit/app-sitemap.yml の UT-737〜UT-741、回した画面は test-unit/app-map-rotate.yml の UT-1706)。
import { describe, expect, it } from 'vitest';
import { MapModel, applyAffine } from '../../../src/renderer/map/map-model.ts';
import { chooseLevel, drawPlan, tilePlacement, treeBounds, visibleTargets } from '../../../src/renderer/map/site-map-plan.ts';
import { parseQuadtree, type QuadNode, type SiteMapInfo } from '../../../src/shared/site-map.ts';

const close = (a: readonly number[], b: readonly number[]) => {
  expect(a).toHaveLength(b.length);
  b.forEach((v, i) => expect(Math.abs(a[i]! - v)).toBeLessThanOrEqual(1e-9));
};

function info(extra: Partial<SiteMapInfo> = {}): SiteMapInfo {
  return { offset: [0, 0], orientation: 0, pixelSize: 0.01, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256, floorId: '1', nodeCount: 4, ...extra };
}
const T = parseQuadtree('610', 2)!;
const node = (level: number, col: number, row: number): QuadNode => ({ level, col, row, parent: null, children: [] });
const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y1], [x1, y1], [x0, y0], [x1, y0]];

describe('UT-737 タイルの置き方: 根は offset を中心とする一辺 tile_size の正方形、段 l・列 c・行 r は一辺 tile_size / 2^l で上の行が +y、画素の v は −y 向き、全体を offset のまわりに orientation だけ回す', () => {
  it('UT-737 a〜e', () => {
    const base = info({ offset: [10, 20] });
    const at = (n: QuadNode, u: number, v: number, i = base) => applyAffine(tilePlacement(i, n), u, v);
    close(at(node(0, 0, 0), 0, 0), [6, 24]);
    close(at(node(0, 0, 0), 256, 256), [14, 16]);
    close(at(node(0, 0, 0), 128, 128), [10, 20]);
    close(at(node(1, 1, 0), 0, 0), [10, 24]);
    close(at(node(1, 1, 0), 256, 256), [14, 20]);
    close(at(node(1, 0, 1), 0, 0), [6, 20]);
    close(at(node(1, 0, 1), 256, 256), [10, 16]);
    close(at(node(2, 2, 0), 0, 0), [10, 24]);
    close(at(node(2, 2, 0), 256, 256), [12, 22]);
    const rot = info({ offset: [10, 20], orientation: Math.PI / 2 });
    close(at(node(0, 0, 0), 0, 0, rot), [6, 16]);
    close(at(node(0, 0, 0), 256, 256, rot), [14, 24]);
  });
});

describe('UT-738 段は tile_size / (tile_size_px × 2^l) ≤ 1 / scale となる最も浅い l で、無ければ depth', () => {
  it('UT-738 scale 9 通り', () => {
    const i = info({ tileSize: 64, depth: 3 });
    expect([0.25, 4, 4.001, 8, 8.001, 16, 32, 32.001, 1000].map((s) => chooseLevel(i, s))).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 3]);
  });
});

describe('UT-739 描くタイルは見えている範囲に交わるノードを根から辿り、選んだ段に着いたノードと、それより浅いが子を持たないノード', () => {
  it('UT-739 a〜h', () => {
    const set = (level: number, corners: [number, number][], i = info()) => new Set(visibleTargets(i, T, level, corners));
    const all = rect(-10, 10, -10, 10);
    expect(set(2, all)).toEqual(new Set([3, 2]));
    expect(set(1, all)).toEqual(new Set([1, 2]));
    expect(set(0, all)).toEqual(new Set([0]));
    expect(set(2, rect(-3, -1, -3, -1))).toEqual(new Set([2]));
    expect(set(2, rect(2.5, 3, 0.5, 1))).toEqual(new Set());
    expect(set(2, rect(5, 6, 5, 6))).toEqual(new Set());
    expect(set(2, rect(1, 1.5, -3, -2.5))).toEqual(new Set());
    expect(set(2, rect(1, 1.5, -3, -2.5), info({ orientation: Math.PI / 2 }))).toEqual(new Set([2]));
  });
});

describe('UT-740 代わりの描き方は、自分の画像が無ければ画像を持つ最も近い祖先の 1 / 2^(段の差) の正方形を対象の場所に描き、どちらも無ければ描かない', () => {
  it('UT-740 a〜d', () => {
    const px = (has: number[]) =>
      drawPlan(T, [3, 2], (k) => has.includes(k)).map((d) => [d.target, d.source, d.u * 256, d.v * 256, d.size * 256]);
    expect(px([3, 2])).toEqual([[3, 3, 0, 0, 256], [2, 2, 0, 0, 256]]);
    expect(px([0])).toEqual([[3, 0, 128, 0, 64], [2, 0, 0, 128, 128]]);
    expect(px([0, 1])).toEqual([[3, 1, 0, 0, 128], [2, 0, 0, 128, 128]]);
    expect(px([])).toEqual([]);
  });
});

describe('UT-741 木の範囲は子を持たないノードのタイルの四隅の外接の矩形(orientation で回した後)', () => {
  it('UT-741 a〜c', () => {
    const b = (i: SiteMapInfo, nodes: QuadNode[]) => {
      const r = treeBounds(i, nodes)!;
      return [r.minX, r.minY, r.maxX, r.maxY];
    };
    close(b(info(), T), [-4, -4, 2, 4]);
    close(b(info({ orientation: Math.PI / 2 }), T), [-4, -4, 4, 2]);
    close(b(info({ depth: 1, quadtree: '0', nodeCount: 1 }), parseQuadtree('0', 1)!), [-4, -4, 4, 4]);
  });
});

describe('UT-1706 サイト地図のタイルは回した画面の 4 隅で選ばれ、対象の集合が完全一致し、どの角度でも画面に写るタイルを読み落とさない', () => {
  // 段 2 まで全部ある四分木(一辺 2 m のタイルが 4 × 4)。
  const FULL = parseQuadtree('fffff', 2)!;
  const view = (deg: number): MapModel => {
    const m = new MapModel();
    m.setViewport(40, 200);
    m.scale = 50;
    m.centerX = 1;
    m.centerY = 1;
    m.setRotation(deg);
    return m;
  };
  const cells = (deg: number) => visibleTargets(info(), FULL, 2, view(deg).screenCorners()).map((k) => `${FULL[k]!.col},${FULL[k]!.row}`);

  it('UT-1706 a 0° と 90° の集合', () => {
    expect(new Set(cells(0))).toEqual(new Set(['2,0', '2,1', '2,2']));
    expect(new Set(cells(90))).toEqual(new Set(['1,1', '2,1', '3,1']));
  });

  it('UT-1706 b・c 全角度で読み落としが無い', () => {
    for (const orientation of [0, Math.PI / 6]) {
      const i = info({ orientation });
      for (let deg = 0; deg < 360; deg += 15) {
        const m = view(deg);
        const targets = new Set(visibleTargets(i, FULL, 2, m.screenCorners()));
        const missed: string[] = [];
        for (let sx = 0; sx <= 40; sx += 5) {
          for (let sy = 0; sy <= 200; sy += 5) {
            const [x, y] = m.toSite(sx, sy);
            for (const [k, n] of FULL.entries()) {
              if (n.level !== 2 || targets.has(k)) continue;
              // タイルの画素へ戻して中に入るかを見る(画面の点がそのタイルに写る)。
              const t = tilePlacement(i, n);
              const det = t.a * t.d - t.b * t.c;
              const u = (t.d * (x - t.e) - t.c * (y - t.f)) / det;
              const v = (t.a * (y - t.f) - t.b * (x - t.e)) / det;
              if (u >= 0 && u <= i.tileSizePx && v >= 0 && v <= i.tileSizePx) missed.push(`${deg}: ${k}`);
            }
          }
        }
        expect(missed).toEqual([]);
      }
    }
  });
});
