// floor-map-geom.ts の置き方・階・扇・当たり・拡大(詳細設計 §21.4.6。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12, FloorView } from '../../../src/shared/bridge-api.ts';
import { MAP_HIT_PX, MAP_MAX_HEIGHT_M, MAP_MIN_HEIGHT_M, applyAffine, floorContaining, composeAffine, datasetFloors, fanOf, floorIndexOf, floorsWithPlans, clampMarker, hitPano, mapBounds, mapFitRect, mapPixelToSite, siteToScreenAffine, zoomMap } from '../../../src/renderer/view/floor-map-geom.ts';
import { planToScreen, screenToPlan } from '../../../src/renderer/view/plan-camera.ts';
import { MAP_ROTATE_ANIM_MS, MAP_ROTATE_MIN_PX, arrowCssDeg, fanScreenAngles, fitMapRect, northUpRotation, panMap, rotateMapDrag, rotationTween, screenToSite } from '../../../src/renderer/view/floor-map-geom.ts';
import { fitPlanRect, panPlan } from '../../../src/renderer/view/plan-camera.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const floor = (f: number, top: number | null, name = 'F'): FloorView => ({ name, building: null, floor: f, top, id: null, region: null });
const close = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

describe('UT-2940 mapPixelToSite は左上の画素の角を (ox, oy + H × res) に、右下を (ox + W × res, oy) に置く', () => {
  it('回さない・座標変換が恒等', () => {
    const t = mapPixelToSite({ resolution: 0.05, origin: [-1, -2, 0] }, 200, IDENTITY);
    close(applyAffine(t, 0, 0), [-1, -2 + 10]);
    close(applyAffine(t, 280, 200), [-1 + 14, -2]);
    close(applyAffine(t, 0.5, 199.5), [-1 + 0.025, -2 + 0.025]);
  });
});

describe('UT-2941 mapPixelToSite は θ で原点の周りに回し、データセットの座標変換の x・y でサイトへ移す', () => {
  it('θ = 90° と、z まわり 90° の回転と平行移動', () => {
    const t = mapPixelToSite({ resolution: 1, origin: [2, 3, Math.PI / 2] }, 10, IDENTITY);
    // 左下の画素の角 (0, 10) は原点のまま、(1, 10) は +x 1 m → 回して +y 1 m。
    close(applyAffine(t, 0, 10), [2, 3]);
    close(applyAffine(t, 1, 10), [2, 4]);
    const rotZ: AffineMatrix12 = [0, -1, 0, 100, 1, 0, 0, 200, 0, 0, 1, 10];
    const u = mapPixelToSite({ resolution: 1, origin: [0, 0, 0] }, 10, rotZ);
    // データセットの (1, 0) はサイトの (100, 201)。
    close(applyAffine(u, 1, 10), [100, 201]);
  });
});

describe('UT-2942 siteToScreenAffine は planToScreen と同じ値で、composeAffine は内側を先に当てる', () => {
  it('3 点で planToScreen・screenToPlan と一致し、合成は順に当てたものと一致する', () => {
    const v = { cx: 10, cy: -5, height: 40 };
    const t = siteToScreenAffine(v, 240, 180);
    for (const [x, y] of [[10, -5], [0, 0], [31.5, 7]] as const) {
      close(applyAffine(t, x, y), planToScreen(v, x, y, 240, 180));
      const [px, py] = applyAffine(t, x, y);
      close(screenToPlan(v, px, py, 240, 180), [x, y]);
    }
    const a = [2, 0, 0, 3, 1, 1] as const;
    const b = [0, 1, -1, 0, 5, 0] as const;
    close(applyAffine(composeAffine(a, b), 2, 3), applyAffine(a, ...applyAffine(b, 2, 3)));
  });
});

describe('UT-2943 floorIndexOf は床 ≤ z < 上端の階で、無ければ最も近い階', () => {
  it('境は上の階・上端の無い階・下と上のはみ出し・並びの順に依らない・階無し', () => {
    const floors = [floor(3, 6, '2F'), floor(0, 3, '1F'), floor(6, null, '3F')];
    expect(floorIndexOf(floors, 0)).toBe(1);
    expect(floorIndexOf(floors, 2.999)).toBe(1);
    expect(floorIndexOf(floors, 3)).toBe(0);
    expect(floorIndexOf(floors, 100)).toBe(2);
    expect(floorIndexOf(floors, -1)).toBe(1);
    expect(floorIndexOf([floor(0, 3), floor(5, 8)], 4.2)).toBe(1);
    expect(floorIndexOf([], 1)).toBeNull();
  });
});

describe('UT-W1603 floorIndexOf の間の高さが両方から同じ距離なら床の低い階', () => {
  it('[0, 3) と [5, 8) の 4.0 は下の階', () => {
    expect(floorIndexOf([floor(5, 8), floor(0, 3)], 4)).toBe(1);
  });
});

describe('UT-2944 datasetFloors はデータセットごとにパノラマの最も多い階(並べば床の低い階)', () => {
  it('多数・同数・階無し', () => {
    const floors = [floor(3, 6), floor(0, 3)];
    const panos = [
      { datasetId: 1, position: [0, 0, 1] as const },
      { datasetId: 1, position: [0, 0, 4] as const },
      { datasetId: 1, position: [0, 0, 5] as const },
      { datasetId: 2, position: [0, 0, 4] as const },
      { datasetId: 2, position: [0, 0, 1] as const },
    ];
    expect([...datasetFloors(panos, floors)]).toEqual([
      [1, 0],
      [2, 1],
    ]);
    expect(datasetFloors(panos, []).size).toBe(0);
  });
});

describe('UT-2945 mapBounds は点を囲む矩形で、空なら null', () => {
  it('3 点と空', () => {
    expect(mapBounds([[1, 5], [-2, 3], [4, -1]])).toEqual({ x0: -2, y0: -1, x1: 4, y1: 5 });
    expect(mapBounds([])).toBeNull();
  });
});

describe('UT-2946 fanOf の開きは 2 atan(縦横比 × tan(縦の画角 / 2))', () => {
  it('縦 90° で縦横比 1 は 90°、縦横比 2 は約 126.87°、向きは yaw', () => {
    expect(fanOf({ yaw: 30, fov: 90 }, 1)).toEqual({ heading: 30, spread: expect.closeTo(90, 9) as unknown as number });
    expect(fanOf({ yaw: 0, fov: 90 }, 2).spread).toBeCloseTo(126.8699, 3);
  });
});

describe('UT-2947 hitPano は 8 px 以内で最も近い印', () => {
  it('最も近い・8 px ちょうど・外れ', () => {
    const pts = [
      { imageId: 1, x: 10, y: 10 },
      { imageId: 2, x: 14, y: 10 },
    ];
    expect(MAP_HIT_PX).toBe(8);
    expect(hitPano(pts, 13, 10)).toBe(2);
    expect(hitPano(pts, 2, 10)).toBe(1);
    expect(hitPano(pts, 1.9, 10)).toBeNull();
    expect(hitPano(pts, 13, 10, 0.5)).toBeNull();
  });
});

describe('UT-2948 zoomMap はカーソルの点を動かさずに縦の長さを変え、2 m〜5 km に丸める', () => {
  it('拡大・縮小の上下限', () => {
    const v = { cx: 0, cy: 0, height: 100 };
    const z = zoomMap(v, 200, 30, -500, 240, 180);
    expect(z.height).toBeCloseTo(100 * Math.exp(-0.75));
    close(screenToPlan(z, 200, 30, 240, 180), screenToPlan(v, 200, 30, 240, 180));
    expect(zoomMap(v, 0, 0, -1e6, 240, 180).height).toBe(MAP_MIN_HEIGHT_M);
    expect(zoomMap(v, 0, 0, 1e6, 240, 180).height).toBe(MAP_MAX_HEIGHT_M);
  });
});

describe('UT-2949 floorContaining は高さを床 ≤ z < 上端 に含む階で、無ければ null', () => {
  it('含む・境・外・重なれば床の高いほう・階無し', () => {
    const floors = [floor(0, 3, '1F'), floor(3, null, '2F')];
    expect(floorContaining(floors, 1)).toBe(0);
    expect(floorContaining(floors, 3)).toBe(1);
    expect(floorContaining(floors, -0.1)).toBeNull();
    expect(floorContaining([floor(0, 10, 'A'), floor(2, 4, 'B')], 3)).toBe(1);
    expect(floorContaining([], 1)).toBeNull();
  });
});

describe('UT-2971 mapFitRect はパノラマがあればその範囲 + 3 m、無ければ地図の角の範囲で、10 m 四方より狭ければ広げる', () => {
  it('パノラマ優先・地図の角・狭い範囲・どちらも無し', () => {
    expect(mapFitRect([[0, 0], [20, 12]], [[-50, -50], [50, 50]])).toEqual({ x0: -3, y0: -3, x1: 23, y1: 15 });
    expect(mapFitRect([], [[-50, -40], [50, 40]])).toEqual({ x0: -50, y0: -40, x1: 50, y1: 40 });
    expect(mapFitRect([[5, 5]], [])).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 });
    expect(mapFitRect([], [])).toBeNull();
  });
});

describe('UT-2972 clampMarker は canvas の中の印をそのまま、外の印を縁の内側 inset px へ寄せる', () => {
  it('中・下の外(kke の全体の視点)・左上の外・右の外', () => {
    expect(clampMarker(100, 50, 240, 180, 8)).toEqual({ x: 100, y: 50, outside: false });
    expect(clampMarker(117, 223, 240, 180, 8)).toEqual({ x: 117, y: 172, outside: true });
    expect(clampMarker(-30, -5, 240, 180, 8)).toEqual({ x: 8, y: 8, outside: true });
    expect(clampMarker(300, 90, 240, 180)).toEqual({ x: 232, y: 90, outside: true });
  });
});

describe('UT-2999 floorsWithPlans はカラーの地図を持つ階と重ならない階を残し、重なる地図の無い階を除き、地図が無いサイトは全部を返す', () => {
  const withId = (id: string | null, name: string, f: number, top: number | null): FloorView => ({ name, building: null, floor: f, top, id, region: null });
  // kke の RVCテストサイト: ◇▽ビル 1FL(−1.21〜3)は 〇〇事務所 1FL(−1.05〜5.96)と重なり、カラーの地図を持たない。
  const floors = [withId('1078', '◇▽ビル 1FL', -1.21, 3), withId('185', 'B1F', -5.08, -1.05), withId('184', '1FL', -1.05, 5.96)];
  it('重なる地図の無い階を除く・空・どの階にも無い・id が null', () => {
    expect(floorsWithPlans(floors, new Set(['185', '184'])).map((f) => f.id)).toEqual(['185', '184']);
    expect(floorsWithPlans(floors, new Set())).toBe(floors);
    expect(floorsWithPlans(floors, new Set(['9']))).toBe(floors);
    expect(floorsWithPlans([withId(null, 'x', -1.21, 3), floors[2]!], new Set(['184'])).map((f) => f.id)).toEqual(['184']);
  });
  it('地図の無い階でも重ならなければ残す(グリッドマップで描く階。上端の無い最上階も)', () => {
    const f = [withId('1', '1F', 0, 4), withId('2', '2F', 4, 8), withId('3', '3F', 8, null)];
    expect(floorsWithPlans(f, new Set(['1'])).map((x) => x.id)).toEqual(['1', '2', '3']);
    expect(floorsWithPlans([withId('1', '1F', 0, 4), withId('x', 'ビル', 2, null)], new Set(['1'])).map((x) => x.id)).toEqual(['1']);
  });
});

// 2D フロアマップの回転(詳細設計 §21.4.6。単体試験仕様 test-unit/floor-map-rotate.yml)。見え方は中心 (10, 20)・縦 30 m、画面 400 × 300 px(1 m = 10 px)。
const RV = { cx: 10, cy: 20, height: 30 } as const;

describe('UT-7801 siteToScreenAffine は回転 0 で planToScreen と同じ値、回すと中心を動かさず画面の中心のまわりに反時計回りに回す', () => {
  it('0° と 90°', () => {
    for (const [x, y] of [[0, 0], [10, 20], [13.5, -4]] as const) close(applyAffine(siteToScreenAffine(RV, 400, 300, 0), x, y), planToScreen(RV, x, y, 400, 300));
    const t = siteToScreenAffine(RV, 400, 300, 90);
    close(applyAffine(t, 10, 20), [200, 150]);
    // +x へ 1 m は画面の上へ 10 px、+y へ 1 m は画面の左へ 10 px。
    close(applyAffine(t, 11, 20), [200, 140]);
    close(applyAffine(t, 10, 21), [190, 150]);
    // 回しても縮尺は変わらない(行列式は −k²)。
    const u = siteToScreenAffine(RV, 400, 300, 33.3);
    expect(u[0] * u[3] - u[1] * u[2]).toBeCloseTo(-100, 9);
  });
});

describe('UT-7802 screenToSite は siteToScreenAffine の逆で、回転 0 で screenToPlan と同じ値', () => {
  it('往復', () => {
    for (const rot of [0, 30, -135.5, 180]) {
      const t = siteToScreenAffine(RV, 400, 300, rot);
      for (const [x, y] of [[0, 0], [400, 300], [123.4, 56.7]] as const) {
        const [sx, sy] = screenToSite(RV, x, y, 400, 300, rot);
        close(applyAffine(t, sx, sy), [x, y]);
      }
    }
    close(screenToSite(RV, 55, 77, 400, 300), screenToPlan(RV, 55, 77, 400, 300));
  });
});

describe('UT-7803 panMap は回した地図でも押した点がカーソルに付いてくる。回転 0 で panPlan と同じ値', () => {
  it('37° と 0°', () => {
    const p = screenToSite(RV, 120, 80, 400, 300, 37);
    const v = panMap(RV, 15, -7, 300, 37);
    close(screenToSite(v, 135, 73, 400, 300, 37), p);
    expect(v.height).toBe(30);
    const z = panMap(RV, 15, -7, 300, 0);
    const q = panPlan(RV, 15, -7, 300);
    close([z.cx, z.cy, z.height], [q.cx, q.cy, q.height]);
  });
});

describe('UT-7804 zoomMap は回した地図でもカーソルの下のサイトの点を保つ', () => {
  it('37°', () => {
    const before = screenToSite(RV, 50, 260, 400, 300, 37);
    const v = zoomMap(RV, 50, 260, 100, 400, 300, 37);
    expect(v.height).toBeCloseTo(30 * Math.exp(100 * 0.0015), 9);
    close(screenToSite(v, 50, 260, 400, 300, 37), before);
  });
});

describe('UT-7805 rotateMapDrag は画面の中心のまわりの角の差だけ回し(押した点がカーソルに付いて回る)、中心に近い点では null', () => {
  it('右から上へ 90° 動かすと反時計回り 90°', () => {
    expect(rotateMapDrag(10, [200, 150], [300, 150], [200, 50])).toBe(100);
    // 押した点のサイトの点が、回した後に今の点に写る。
    const p = screenToSite(RV, 300, 150, 400, 300, 10);
    close(applyAffine(siteToScreenAffine(RV, 400, 300, 100), p[0], p[1]), [200, 50]);
  });
  it('丸めと範囲・中心の近く', () => {
    expect(rotateMapDrag(170, [200, 150], [300, 150], [200, 50])).toBe(-100);
    expect(rotateMapDrag(0, [200, 150], [300, 150], [200, 250])).toBe(-90);
    expect(rotateMapDrag(0, [200, 150], [200 + MAP_ROTATE_MIN_PX - 1, 150], [200, 50])).toBeNull();
    expect(rotateMapDrag(0, [200, 150], [300, 150], [200, 150 + MAP_ROTATE_MIN_PX - 1])).toBeNull();
  });
});

describe('UT-7806 northUpRotation は北の向きから北を上にする回転を求め(分からなければ 0)、arrowCssDeg は向きが画面で指す向きを CSS の回しにする', () => {
  it('北を上', () => {
    expect(northUpRotation(null)).toBe(0);
    expect(northUpRotation(90)).toBe(0);
    expect(northUpRotation(0)).toBe(90);
    expect(northUpRotation(120)).toBe(-30);
    expect(northUpRotation(Number.NaN)).toBe(0);
  });
  it('矢印', () => {
    expect(arrowCssDeg(90, 0)).toBe(0);
    expect(arrowCssDeg(90, 30)).toBe(-30);
    expect(arrowCssDeg(0, 0)).toBe(90);
    expect(arrowCssDeg(90, 180)).toBe(180);
    // 北を上にした回転では北の矢印がいつも上を指す。
    for (const n of [37, -100, 179.9]) expect(arrowCssDeg(n, northUpRotation(n))).toBe(0);
  });
});

describe('UT-7807 rotationTween は近い向きへ ease-out で進め、割合は 0〜1 に丸め、終わりは目当ての角度', () => {
  it('値', () => {
    expect(MAP_ROTATE_ANIM_MS).toBe(200);
    expect(rotationTween(170, -170, 0)).toBe(170);
    expect(rotationTween(170, -170, 0.5)).toBe(-175);
    expect(rotationTween(170, -170, 1)).toBe(-170);
    expect(rotationTween(170, -170, -1)).toBe(170);
    expect(rotationTween(170, -170, 2)).toBe(-170);
    expect(rotationTween(10, 0, 0.5)).toBe(2.5);
  });
});

describe('UT-7808 fanScreenAngles は扇の向きに地図の回転を足し、画面の y の下向きの分だけ符号を反す', () => {
  it('0° と 30°', () => {
    close(fanScreenAngles(90, 60), [(-120 * Math.PI) / 180, (-60 * Math.PI) / 180]);
    close(fanScreenAngles(90, 60, 30), [(-150 * Math.PI) / 180, (-90 * Math.PI) / 180]);
  });
});

describe('UT-7809 fitMapRect は回した矩形の外接で収め、回転 0 で fitPlanRect と同じ値', () => {
  it('0°・90°・33°', () => {
    const rect = { x0: 0, y0: 0, x1: 40, y1: 10 };
    const a = fitMapRect(rect, 2, 0);
    expect(a).toEqual(fitPlanRect(rect, 2, null));
    close([a.cx, a.cy, a.height], [20, 5, 22]);
    const b = fitMapRect(rect, 2, 90);
    close([b.cx, b.cy, b.height], [20, 5, 44]);
    const c = fitMapRect(rect, 2, 33);
    const t = siteToScreenAffine(c, 400, 200, 33);
    for (const [x, y] of [[0, 0], [40, 0], [0, 10], [40, 10]] as const) {
      const [sx, sy] = applyAffine(t, x, y);
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sx).toBeLessThanOrEqual(400);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sy).toBeLessThanOrEqual(200);
    }
  });
});
