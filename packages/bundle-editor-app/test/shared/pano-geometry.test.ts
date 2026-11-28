// shared/pano-geometry.ts(詳細設計 §4.23。test-unit/app-shared.yml の UT-420〜UT-425・UT-436・UT-W105・UT-W106)。
// 方向の期待値は pano-geometry.ts を通さず、手で決めた値で持つ(詳細設計 §5.18)。
import { describe, expect, it } from 'vitest';
import {
  cubeDirection,
  cubePosition,
  equirectDirection,
  equirectPosition,
  halfDiagonal,
  pixelOfDirection,
  regionCell,
  regionBounds,
  regionCone,
  type RegionBounds,
  regionOrigin,
  visibleRegions,
  type Vec3,
} from '../../src/shared/pano-geometry.ts';

const S = Math.SQRT1_2;
const DEG = Math.PI / 180;

function expectVec(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((v, i) => expect(Math.abs(actual[i]! - v)).toBeLessThanOrEqual(1e-9));
}

function norm(v: Vec3): Vec3 {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
}

function latLon(d: Vec3): [number, number] {
  return [Math.atan2(d[2], Math.hypot(d[0], d[1])) / DEG, Math.atan2(d[1], d[0]) / DEG];
}

describe('UT-420 正距円筒の位置と方向を §3.9 の式で相互に変換する(core の UT-210 と同じ値)', () => {
  it('UT-420 位置 → 方向', () => {
    const cases: [number, number, Vec3][] = [
      [256, 128, [1, 0, 0]],
      [128, 128, [0, 1, 0]],
      [384, 128, [0, -1, 0]],
      [0, 128, [-1, 0, 0]],
      [512, 128, [-1, 0, 0]],
      [100, 0, [0, 0, 1]],
      [100, 256, [0, 0, -1]],
      [256, 64, [S, 0, S]],
    ];
    for (const [x, y, d] of cases) expectVec(equirectDirection(512, 256, x, y), d);
  });

  it('UT-420 方向 → 位置(x は [0, W) にそろえる)', () => {
    expectVec(equirectPosition(512, 256, [1, 0, 0]), [256, 128]);
    expectVec(equirectPosition(512, 256, [0, 1, 0]), [128, 128]);
    expectVec(equirectPosition(512, 256, [-1, 0, 0]), [0, 128]);
    expectVec(equirectPosition(512, 256, [S, S, 0]), [192, 128]);
    expectVec(equirectPosition(512, 256, [0, -1, 0]), [384, 128]);
  });
});

describe('UT-421 キューブの面の位置と方向を面ごとの式で相互に変換する(core の UT-211 と同じ値)', () => {
  it('UT-421 位置 → 方向', () => {
    const centers: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    centers.forEach((d, face) => expectVec(cubeDirection(128, face, 64, 64), d));
    expectVec(cubeDirection(128, 0, 0, 64), [S, S, 0]);
    expectVec(cubeDirection(128, 0, 64, 0), [S, 0, S]);
    expectVec(cubeDirection(128, 4, 64, 0), [-S, 0, S]);
    expectVec(cubeDirection(128, 4, 128, 64), [0, -S, S]);
    expectVec(cubeDirection(128, 5, 64, 0), [S, 0, -S]);
  });

  it('UT-421 方向 → 面と位置', () => {
    const cases: [Vec3, number, number, number][] = [
      [[1, 0.5, 0], 0, 32, 64],
      [[0.2, 1, -0.5], 2, 76.8, 96],
      [[0.5, 0.25, 1], 4, 48, 96],
      [[-0.5, 0.25, -1], 5, 48, 96],
      [[-1, 0.3, 0.2], 1, 83.2, 51.2],
      [[0.4, -1, 0.6], 3, 38.4, 25.6],
    ];
    for (const [d, face, a, b] of cases) {
      const p = cubePosition(128, d);
      expect(p.face).toBe(face);
      expectVec([p.a, p.b], [a, b]);
    }
  });
});

describe('UT-422 区画 m の割り当ては §2.3 と同じ(正距円筒は列 m mod 8・行 ⌊m/8⌋、キューブは面 ⌊m/8⌋ と面の中の 2 列 × 4 行)', () => {
  it('UT-422 正距円筒とキューブの割り当てと左上', () => {
    expect([0, 7, 8, 31].map((m) => regionCell('equirect', m)).map((c) => [c.col, c.row])).toEqual([[0, 0], [7, 0], [0, 1], [7, 3]]);
    expect(regionOrigin('equirect', 11, 64)).toEqual([192, 64]);
    expect([0, 1, 2, 7, 8, 47].map((m) => regionCell('cubemap', m)).map((c) => [c.face, c.col, c.row])).toEqual([
      [0, 0, 0], [0, 1, 0], [0, 0, 1], [0, 1, 3], [1, 0, 0], [5, 1, 3],
    ]);
    expect(regionCell('cubemap', 13).face).toBe(1);
    expect(regionOrigin('cubemap', 13, 64)).toEqual([64, 64]);
  });
});

describe('UT-423 区画の中心の方向と外接円錐の半径(中心から縁までの最大の角)を求める', () => {
  it('UT-423 正距円筒の m = 0・11・27', () => {
    const expected: [number, number, number][] = [
      [0, 67.5, 157.5],
      [11, 22.5, 22.5],
      [27, -67.5, 22.5],
    ];
    for (const [m, lat, lon] of expected) {
      const [la, lo] = latLon(regionCone('equirect', m).center);
      expect(Math.abs(la - lat)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(lo - lon)).toBeLessThanOrEqual(1e-9);
    }
    const polar = Math.acos(Math.sin(67.5 * DEG) * Math.sin(45 * DEG) + Math.cos(67.5 * DEG) * Math.cos(45 * DEG) * Math.cos(22.5 * DEG));
    const middle = Math.acos(Math.cos(22.5 * DEG) ** 2);
    expect(Math.abs(regionCone('equirect', 0).radius - polar)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(regionCone('equirect', 27).radius - polar)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(regionCone('equirect', 11).radius - middle)).toBeLessThanOrEqual(1e-9);
  });

  it('UT-423 キューブの m = 0・2', () => {
    expectVec(regionCone('cubemap', 0).center, norm([1, 0.5, 0.75]));
    expectVec(regionCone('cubemap', 2).center, norm([1, 0.5, 0.25]));
    expect(Math.abs(regionCone('cubemap', 0).radius - Math.acos(1.375 / Math.sqrt(1.8125 * 1.25)))).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(regionCone('cubemap', 2).radius - Math.acos(1 / Math.sqrt(1.3125)))).toBeLessThanOrEqual(1e-9);
  });
});

describe('UT-424 正距円筒の視野の区画は「中心との角 ≤ 半径 + 視野の対角の半分」で選び、角の小さい順に並べる', () => {
  it('UT-424 +x を向いた縦の画角 60°・縦横比 1', () => {
    expect(Math.abs(halfDiagonal(60, 1) - Math.atan(Math.tan(30 * DEG) * Math.SQRT2))).toBeLessThanOrEqual(1e-12);
    const picked = visibleRegions('equirect', [1, 0, 0], 60, 1);
    expect(new Set(picked)).toEqual(new Set([10, 11, 12, 13, 18, 19, 20, 21]));
    expect(picked).toHaveLength(8);
    expect(new Set(picked.slice(0, 4))).toEqual(new Set([11, 12, 19, 20]));
    expect(new Set(picked.slice(4))).toEqual(new Set([10, 13, 18, 21]));
  });
});

describe('UT-425 キューブの視野の区画も同じ規則で選び、角の小さい順に並べる', () => {
  it('UT-425 +z を向いた縦の画角 60°・縦横比 1', () => {
    const picked = visibleRegions('cubemap', [0, 0, 1], 60, 1);
    expect(new Set(picked)).toEqual(new Set([0, 1, 8, 9, 16, 17, 24, 25, 32, 33, 34, 35, 36, 37, 38, 39]));
    expect(picked).toHaveLength(16);
    expect(new Set(picked.slice(0, 4))).toEqual(new Set([34, 35, 36, 37]));
    expect(new Set(picked.slice(4, 8))).toEqual(new Set([32, 33, 38, 39]));
    expect(new Set(picked.slice(8))).toEqual(new Set([0, 1, 8, 9, 16, 17, 24, 25]));
  });
});

describe('UT-W105 正距円筒で真上を向いたとき(経度が決まらない向き)も視野の区画を選べる', () => {
  it('UT-W105 +z を向いた縦の画角 60°・縦横比 1', () => {
    const picked = visibleRegions('equirect', [0, 0, 1], 60, 1);
    expect(new Set(picked)).toEqual(new Set(Array.from({ length: 16 }, (_, i) => i)));
    expect(new Set(picked.slice(0, 8))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7]));
  });
});

describe('UT-436 方向の画素は区画のタイルの中の位置として返し、端は範囲に丸める(正距円筒はタイル 8 × 4、キューブは面ごとに 2 列 × 4 行)', () => {
  it('UT-436 a 正距円筒(タイル 4 × 4、段の画像 32 × 16)', () => {
    const dirs: Vec3[] = [[1, 0, 0], [0, 0, 1], [0, 0, -1], [-1, 0, 0], [-1, -1e-9, 0], [0, 1, 0]];
    expect(dirs.map((d) => pixelOfDirection('equirect', d, 4, 4))).toEqual([
      { region: 20, px: 0, py: 0 },
      { region: 4, px: 0, py: 0 },
      { region: 28, px: 0, py: 3 },
      { region: 16, px: 0, py: 0 },
      { region: 23, px: 3, py: 0 },
      { region: 18, px: 0, py: 0 },
    ]);
  });
  it('UT-436 b キューブ(タイル 4 × 2、面 8 × 8)', () => {
    const dirs: Vec3[] = [[1, 0, 0], [1, 1, 1], [1, -1, -1], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    expect(dirs.map((d) => pixelOfDirection('cubemap', d, 4, 2))).toEqual([
      { region: 5, px: 0, py: 0 },
      { region: 0, px: 0, py: 0 },
      { region: 7, px: 3, py: 1 },
      { region: 13, px: 0, py: 0 },
      { region: 21, px: 0, py: 0 },
      { region: 29, px: 0, py: 0 },
      { region: 37, px: 0, py: 0 },
      { region: 45, px: 0, py: 0 },
    ]);
  });
});

describe('UT-W106 範囲外の面の番号と区画の番号は RangeError', () => {
  it('UT-W106 面 0〜5 と区画 0〜31 / 0〜47 の境目', () => {
    expect(() => cubeDirection(8, 5, 4, 4)).not.toThrow();
    for (const face of [6, -1]) expect(() => cubeDirection(8, face, 4, 4)).toThrow(RangeError);
    expect(regionCone('equirect', 31).region).toBe(31);
    expect(regionCone('cubemap', 47).region).toBe(47);
    for (const [format, m] of [['equirect', 32], ['cubemap', 48], ['equirect', -1]] as const) expect(() => regionCone(format, m)).toThrow(RangeError);
  });
});

describe('UT-570 pano-geometry の方向と画素は core の幾何の入口と同じ参照で、逆回転は共役の回転と一致する', () => {
  it('UT-570 1. 6 組がどれも === で等しい', async () => {
    const shared = await import('../../src/shared/pano-geometry.ts');
    const core = await import('@bundle-editor/core/geometry');
    for (const name of ['rotateByQuat', 'equirectDirection', 'equirectPosition', 'cubeDirection', 'cubePosition', 'LEVEL_COUNT'] as const) {
      expect(shared[name], name).toBe(core[name]);
    }
  });

  it('UT-570 2. z 軸まわり 90° の逆回転と、正規化した四元数の往復', async () => {
    const { rotateByQuat, rotateByQuatInverse } = await import('../../src/shared/pano-geometry.ts');
    // 四元数は [w, x, y, z](仕様の (x, y, z, w) = (0, 0, sin 45°, cos 45°))。
    expectVec(rotateByQuatInverse([Math.cos(Math.PI / 4), 0, 0, Math.sin(Math.PI / 4)], [0, 1, 0]), [1, 0, 0]);
    const n = Math.hypot(0.1, -0.3, 0.5, 0.8);
    const q = [0.8 / n, 0.1 / n, -0.3 / n, 0.5 / n] as const;
    expectVec(rotateByQuatInverse(q, rotateByQuat(q, [1, 2, 3])), [1, 2, 3]);
  });
});

// ---- 区画の外接(正距円筒の表示。詳細設計 §4.38。test-unit/app-pano-equirect.yml の UT-863〜UT-865) ----

/** 外接 b が期待 [latMin, latMax, lonMin, lonMax] を各端で外へ 0 より大きく 1° 以下だけ広げた値か(lockLon は経度をちょうどで見る)。 */
function widened(b: RegionBounds, want: readonly [number, number, number, number], lockLat: readonly boolean[] = [false, false], lockLon = false): void {
  const out = [want[0] - b.latMin, b.latMax - want[1], want[2] - b.lonMin, b.lonMax - want[3]];
  out.forEach((d, i) => {
    const locked = i < 2 ? lockLat[i] === true : lockLon;
    if (locked) expect(Math.abs(d), `端 ${i}`).toBeLessThan(5e-5);
    else {
      expect(d, `端 ${i}`).toBeGreaterThan(0);
      expect(d, `端 ${i}`).toBeLessThanOrEqual(1 + 5e-5);
    }
  });
}

describe('UT-863 正距円筒の区画の外接は経度 45° × 緯度 45° の長方形そのもので、32 区画すべてが式と完全一致する', () => {
  it('UT-863 1・2', () => {
    for (let m = 0; m < 32; m++) {
      const c = m % 8;
      const r = Math.floor(m / 8);
      expect(regionBounds('equirect', m)).toEqual({ latMin: 45 - 45 * r, latMax: 90 - 45 * r, lonMin: 135 - 45 * c, lonMax: 180 - 45 * c });
    }
    expect(regionBounds('equirect', 0)).toEqual({ latMin: 45, latMax: 90, lonMin: 135, lonMax: 180 });
    expect(regionBounds('equirect', 12)).toEqual({ latMin: 0, latMax: 45, lonMin: -45, lonMax: 0 });
    expect(regionBounds('equirect', 31)).toEqual({ latMin: -90, latMax: -45, lonMin: -180, lonMax: -135 });
    for (let m = 0; m < 32; m++) {
      const b = regionBounds('equirect', m);
      expect(b.lonMax - b.lonMin).toBe(45);
      expect(b.lonMin >= -180 && b.lonMax <= 180).toBe(true);
    }
  });
});

describe('UT-864 キューブの横の 4 面の区画の外接は、縁の方向の緯度経度の外接にわずかな余白を足したもの', () => {
  it('UT-864 1〜3', () => {
    const lat: Record<number, [number, number]> = { 0: [19.4712, 45], 1: [0, 26.5651], 2: [-26.5651, 0], 3: [-45, -19.4712] };
    const lon: Record<string, [number, number]> = {
      '0,0': [0, 45],
      '0,1': [-45, 0],
      '1,0': [-180, -135],
      '1,1': [135, 180],
      '2,0': [90, 135],
      '2,1': [45, 90],
      '3,0': [-90, -45],
      '3,1': [-135, -90],
    };
    for (let f = 0; f < 4; f++) {
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 2; c++) {
          const b = regionBounds('cubemap', 8 * f + 2 * r + c);
          const la = lat[r]!;
          const lo = lon[`${f},${c}`]!;
          // 赤道に接する端(緯度 0)も外へ広げる。
          widened(b, [la[0], la[1], lo[0], lo[1]]);
          expect(b.lonMax - b.lonMin).toBeLessThan(360);
        }
      }
    }
  });
});

describe('UT-865 キューブの上・下の面は面の中央を角に持つ 4 区画ずつを経度の全幅にし、継ぎ目に接する区画だけ外接が ±180 をはみ出す', () => {
  it('UT-865 1〜3', () => {
    for (const m of [34, 35, 36, 37]) widened(regionBounds('cubemap', m), [41.8103, 90, -180, 180], [false, true], true);
    for (const m of [42, 43, 44, 45]) widened(regionBounds('cubemap', m), [-90, -41.8103, -180, 180], [true, false], true);
    const up: [number, number] = [35.2644, 63.4349];
    const down: [number, number] = [-63.4349, -35.2644];
    const rows: [number, [number, number], [number, number]][] = [
      [32, up, [116.5651, 180]],
      [33, up, [-180, -116.5651]],
      [38, up, [0, 63.4349]],
      [39, up, [-63.4349, 0]],
      [40, down, [0, 63.4349]],
      [41, down, [-63.4349, 0]],
      [46, down, [116.5651, 180]],
      [47, down, [-180, -116.5651]],
    ];
    for (const [m, la, lo] of rows) widened(regionBounds('cubemap', m), [la[0], la[1], lo[0], lo[1]]);
    const all = Array.from({ length: 48 }, (_, m) => ({ m, b: regionBounds('cubemap', m) }));
    expect(new Set(all.filter((x) => x.b.lonMin === -180 && x.b.lonMax === 180).map((x) => x.m))).toEqual(new Set([34, 35, 36, 37, 42, 43, 44, 45]));
    expect(new Set(all.filter((x) => x.b.lonMin < -180 || x.b.lonMax > 180).map((x) => x.m))).toEqual(new Set([8, 9, 10, 11, 12, 13, 14, 15, 32, 33, 46, 47]));
  });
});

describe('UT-W311 区画の外接は範囲外の区画の番号を RangeError で拒む(test-unit/app-pano-equirect.yml)', () => {
  it('UT-W311 1', () => {
    for (const [format, m] of [['equirect', 32], ['cubemap', 48], ['equirect', -1], ['cubemap', 1.5]] as const) expect(() => regionBounds(format, m)).toThrow(RangeError);
    expect(() => regionBounds('cubemap', 47)).not.toThrow();
  });
});
