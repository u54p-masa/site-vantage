// 方向と画素(詳細設計 §4.13。単体試験仕様 test-unit/mask-geometry.yml の UT-210〜UT-215)。
// 期待値は本体の projection.ts を通さず手で決めた値で持つ(詳細設計 §5.7)。浮動小数の比較は差 1e-9 以内。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { rayEntry } from '../src/mask/geometry.ts';
import {
  checkDepthTiles,
  cubeDirection,
  cubePosition,
  depthPixelOf,
  equirectDirection,
  equirectPosition,
  FACE,
  LevelSizes,
  levelGeometry,
  pixelsPerDegree,
  rotateByQuat,
  wrapCubePixel,
  wrapEquirectPixel,
  type TileSize,
} from '../src/mask/projection.ts';
import { maskPanorama } from '../src/mask/pano-mask.ts';
import type { PanoMaskJob, Prism } from '../src/mask/types.ts';
import { makeMaskNvr, maskPanoJob, plannedRectMask, sceneDepth, type MaskNvr } from './synth/index.ts';

const S = Math.SQRT1_2;
const close = (actual: readonly number[], expected: readonly number[]): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => expect(Math.abs(v - (expected[i] as number))).toBeLessThanOrEqual(1e-9));
};
const unit = (v: readonly [number, number, number]): [number, number, number] => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};

describe('UT-210 正距円筒の位置と方向を式どおりに相互に変換し、経度 ±180° は輪にする', () => {
  const W = 512;
  const H = 256;

  it('UT-210 a. 位置 → 方向', () => {
    const cases: [number, number, [number, number, number]][] = [
      [256, 128, [1, 0, 0]],
      [128, 128, [0, 1, 0]],
      [384, 128, [0, -1, 0]],
      [0, 128, [-1, 0, 0]],
      [512, 128, [-1, 0, 0]],
      [100, 0, [0, 0, 1]],
      [100, 256, [0, 0, -1]],
      [256, 64, [S, 0, S]],
    ];
    for (const [x, y, d] of cases) close(equirectDirection(W, H, x, y), d);
  });

  it('UT-210 b. 方向 → 位置(x は [0, W) にそろえる)', () => {
    close(equirectPosition(W, H, [1, 0, 0]), [256, 128]);
    close(equirectPosition(W, H, [0, 1, 0]), [128, 128]);
    close(equirectPosition(W, H, [-1, 0, 0]), [0, 128]);
    close(equirectPosition(W, H, [S, S, 0]), [192, 128]);
    close(equirectPosition(W, H, [0, -1, 0]), [384, 128]);
    // −0 の y(atan2 が −180° を返す)も x = 0 にそろえる。
    close(equirectPosition(W, H, [-1, -0, 0]), [0, 128]);
  });
});

describe('UT-211 キューブの面の位置と方向を面ごとの式で相互に変換し、逆は絶対値が最大の軸で面を選ぶ', () => {
  const N = 128;

  it('UT-211 a. 位置 → 方向(6 面の中央と縁)', () => {
    close(cubeDirection(N, FACE.front, 64, 64), [1, 0, 0]);
    close(cubeDirection(N, FACE.back, 64, 64), [-1, 0, 0]);
    close(cubeDirection(N, FACE.left, 64, 64), [0, 1, 0]);
    close(cubeDirection(N, FACE.right, 64, 64), [0, -1, 0]);
    close(cubeDirection(N, FACE.up, 64, 64), [0, 0, 1]);
    close(cubeDirection(N, FACE.down, 64, 64), [0, 0, -1]);
    close(cubeDirection(N, FACE.front, 0, 64), [S, S, 0]);
    close(cubeDirection(N, FACE.front, 64, 0), [S, 0, S]);
    close(cubeDirection(N, FACE.up, 64, 0), [-S, 0, S]);
    close(cubeDirection(N, FACE.up, 128, 64), [0, -S, S]);
    close(cubeDirection(N, FACE.down, 64, 0), [S, 0, -S]);
    expect(() => cubeDirection(N, 6, 0, 0)).toThrow(RangeError);
  });

  it('UT-211 b. 方向 → 面と位置', () => {
    const cases: [[number, number, number], number, number, number][] = [
      [[1, 0.5, 0], FACE.front, 32, 64],
      [[0.2, 1, -0.5], FACE.left, 76.8, 96],
      [[0.5, 0.25, 1], FACE.up, 48, 96],
      [[-0.5, 0.25, -1], FACE.down, 48, 96],
      [[-1, 0.3, 0.2], FACE.back, 83.2, 51.2],
      [[0.4, -1, 0.6], FACE.right, 38.4, 25.6],
    ];
    for (const [d, face, a, b] of cases) {
      const p = cubePosition(N, d);
      expect(p.face).toBe(face);
      close([p.a, p.b], [a, b]);
    }
  });

  it('UT-211 補 絶対値が並んだ方向は x → y → z の順に先の軸の面を採る', () => {
    expect(cubePosition(N, [1, 1, 1]).face).toBe(FACE.front);
    expect(cubePosition(N, [0, -1, 1]).face).toBe(FACE.right);
    expect(cubePosition(N, [-1, 0, -1]).face).toBe(FACE.back);
  });
});

describe('UT-212 段の大きさ・1 度あたりの画素・段の画素から深度の画素への対応を式どおりに求める', () => {
  it('UT-212 a. 正距円筒のタイルの幅 8・16・32・64 の段は W 64・128・256・512、H = W / 2、1 度あたり W / 360', () => {
    [8, 16, 32, 64].forEach((tw, level) => {
      const g = levelGeometry('equirect', level, tw, tw);
      expect([g.width, g.height]).toEqual([8 * tw, 4 * tw]);
    });
    expect(pixelsPerDegree('equirect', 512)).toBe(512 / 360);
  });

  it('UT-212 b. キューブのタイル 8 × 4・64 × 32 の段は N 16・128、1 度あたり N / 2 × π / 180', () => {
    expect(levelGeometry('cubemap', 0, 8, 4).width).toBe(16);
    expect(levelGeometry('cubemap', 3, 64, 32)).toMatchObject({ width: 128, height: 128 });
    expect(Math.abs(pixelsPerDegree('cubemap', 128) - (64 * Math.PI) / 180)).toBeLessThanOrEqual(1e-12);
  });

  it('UT-212 c・d. 段の画素の中心を含む深度の画素', () => {
    expect([7, 8, 511].map((x) => depthPixelOf(512, 64, x))).toEqual([0, 1, 63]);
    expect([1, 2].map((x) => depthPixelOf(128, 64, x))).toEqual([0, 1]);
    expect([0, 63].map((x) => depthPixelOf(64, 64, x))).toEqual([0, 63]);
    expect([3, 4].map((a) => depthPixelOf(128, 32, a))).toEqual([0, 1]);
    expect([0, 15].map((a) => depthPixelOf(16, 32, a))).toEqual([1, 31]);
  });
});

/** 深度タイルの大きさの並び(既定 8 × 8、over で上書き)。 */
function depthSizes(format: 'equirect' | 'cubemap', size: readonly [number, number], over: Record<number, readonly [number, number]> = {}): TileSize[] {
  const [first, count] = format === 'equirect' ? [128, 32] : [192, 48];
  return Array.from({ length: count }, (_, i) => {
    const [width, height] = over[first + i] ?? size;
    return { index: first + i, width, height };
  });
}

const codeAndParams = (fn: () => unknown): { code: string; params: unknown } | null => {
  try {
    fn();
  } catch (error) {
    if (error instanceof BundleEditorError) return { code: error.code, params: error.params };
    throw error;
  }
  return null;
};

describe('UT-213 タイルの大きさの食い違いは画像なら TILE_FORMAT、深度なら DEPTH_FORMAT で、最初に食い違ったタイルの番号を示す', () => {
  const entry = 'd0/pano/00000.nvr';

  it('UT-213 a. 深度 k = 130 だけ 7 × 8 は DEPTH_FORMAT(index 130)、f. キューブで深度 k = 200 だけ 16 × 7 は index 200', () => {
    expect(codeAndParams(() => checkDepthTiles('equirect', entry, depthSizes('equirect', [8, 8], { 130: [7, 8] })))).toEqual({
      code: 'DEPTH_FORMAT',
      params: { entry, index: 130 },
    });
    expect(codeAndParams(() => checkDepthTiles('cubemap', entry, depthSizes('cubemap', [16, 8], { 200: [16, 7] })))).toEqual({
      code: 'DEPTH_FORMAT',
      params: { entry, index: 200 },
    });
  });

  it('UT-213 e. 変えない(対照)は誤りにならず、深度の大きさを返す', () => {
    expect(checkDepthTiles('equirect', entry, depthSizes('equirect', [8, 8]))).toMatchObject({ width: 64, height: 32 });
    expect(checkDepthTiles('cubemap', entry, depthSizes('cubemap', [16, 8]))).toMatchObject({ width: 32, height: 32 });
    expect(() => checkDepthTiles('equirect', entry, [])).toThrow(RangeError);
  });

  it('UT-213 g. 深度タイルが全部 7 × 7(深度の幅 56)で最上段の幅 512 が整数倍でなければ DEPTH_FORMAT(index 128)', () => {
    const depth = checkDepthTiles('equirect', entry, depthSizes('equirect', [7, 7]));
    expect(codeAndParams(() => new LevelSizes('equirect', entry, depth).accept(0, 8, 8))).toEqual({
      code: 'DEPTH_FORMAT',
      params: { entry, index: 128 },
    });
    // キューブは深度の最初のタイル 192。
    const cubeDepth = checkDepthTiles('cubemap', entry, depthSizes('cubemap', [14, 7]));
    expect(codeAndParams(() => new LevelSizes('cubemap', entry, cubeDepth).accept(0, 8, 4))?.params).toEqual({ entry, index: 192 });
  });

  it('UT-213 補 画像タイルは受けた順に照らし合わせ、2 倍の規則・縦横比に合わなければ TILE_FORMAT(b・c・d の部品)', () => {
    const depth = checkDepthTiles('equirect', entry, depthSizes('equirect', [8, 8]));
    // b. k = 107(段 3)だけ 32 × 32。
    const b = new LevelSizes('equirect', entry, depth);
    expect(b.accept(11, 8, 8)).toMatchObject({ level: 0, width: 64 });
    expect(codeAndParams(() => b.accept(107, 32, 32))).toEqual({ code: 'TILE_FORMAT', params: { entry, index: 107 } });
    // c. 段 3 が段 2 と同じ大きさ。
    const c = new LevelSizes('equirect', entry, depth);
    c.accept(64, 32, 32);
    expect(codeAndParams(() => c.accept(96, 32, 32))?.params).toEqual({ entry, index: 96 });
    // d. 幅 : 高さ = 2 : 1 は最初のタイルで弾く。
    expect(codeAndParams(() => new LevelSizes('equirect', entry, depth).accept(0, 8, 4))?.params).toEqual({ entry, index: 0 });
    // 対照: 段 3 のタイルから受けても全段の大きさが決まる。
    const e = new LevelSizes('equirect', entry, depth);
    expect(e.levelOf(0)).toBeNull();
    expect(e.accept(100, 64, 64)).toMatchObject({ level: 3, width: 512, height: 256 });
    expect(e.levelOf(1)).toMatchObject({ width: 128, tileWidth: 16 });
    expect(e.accept(64, 32, 32)).toMatchObject({ level: 2, width: 256 });
    expect(() => e.accept(130, 8, 8)).toThrow(RangeError);
  });

  /** nvrMask(maskPanorama)に 2D マスク 1 つを当てた誤り(誤りにならなければ null)。 */
  const run = async (nvr: MaskNvr, mask: ReturnType<typeof plannedRectMask>) => {
    try {
      await maskPanorama(nvr.bytes, maskPanoJob({ format: nvr.format, masks2d: [mask] }) as PanoMaskJob);
    } catch (error) {
      if (error instanceof BundleEditorError) return { code: error.code, params: error.params };
      throw error;
    }
    return null;
  };

  it('UT-213 a〜g を makeMaskNvr と nvrMask(maskPanorama)の検査で流す', async () => {
    // k = 107 に当たる(UT-255 a)・k = 96 と k = 0 に当たる(段 0 の左上)2D 矩形。
    const m107 = plannedRectMask('M1', [5, 15], [0, 10]);
    const m96 = plannedRectMask('M1', [50, 60], [150, 170]);
    const level = (k: number): number => Math.floor(k / 32);
    // a. 深度 k = 130 だけ 7 × 8。
    const a = await makeMaskNvr({ format: 'equirect', depth: sceneDepth({ format: 'equirect', tileSize: (k) => (k === 130 ? [7, 8] : undefined) }) });
    expect(await run(a, m107)).toEqual({ code: 'DEPTH_FORMAT', params: { entry, index: 130 } });
    // b. 画像 k = 107 だけ 32 × 32。
    const b = await makeMaskNvr({ format: 'equirect', tileSize: (k) => (k === 107 ? [32, 32] : undefined) });
    expect(await run(b, m107)).toEqual({ code: 'TILE_FORMAT', params: { entry, index: 107 } });
    // c. 段 3 の画像 32 枚がすべて段 2 と同じ大きさ。
    const c = await makeMaskNvr({ format: 'equirect', tileSize: (k) => (level(k) === 3 ? [32, 32] : undefined) });
    expect(await run(c, m96)).toEqual({ code: 'TILE_FORMAT', params: { entry, index: 96 } });
    // d. 全段の画像が幅 : 高さ = 2 : 1。
    const d = await makeMaskNvr({ format: 'equirect', tileSize: (k) => [8 * 2 ** level(k), 4 * 2 ** level(k)] });
    expect(await run(d, m96)).toEqual({ code: 'TILE_FORMAT', params: { entry, index: 0 } });
    // e. 変えない(対照)。
    expect(await run(await makeMaskNvr({ format: 'equirect' }), m107)).toBeNull();
    // f. キューブで深度 k = 200 だけ 16 × 7。
    const f = await makeMaskNvr({ format: 'cubemap', depth: sceneDepth({ format: 'cubemap', tileSize: (k) => (k === 200 ? [16, 7] : undefined) }) });
    expect(await run(f, plannedRectMask('M1', [-5, 5], [-5, 5]))).toEqual({ code: 'DEPTH_FORMAT', params: { entry, index: 200 } });
    // g. 深度タイルを全部 7 × 7(深度の幅 56)。
    const g = await makeMaskNvr({ format: 'equirect', depth: sceneDepth({ format: 'equirect', depthTile: [7, 7] }) });
    expect(await run(g, m96)).toEqual({ code: 'DEPTH_FORMAT', params: { entry, index: 128 } });
  });

  it('UT-213 補 nvrMask は変えないタイルの大きさを見ない(段の大きさの仮定は読める最初のタイルの見出しから取り、食い違えば変えるタイルの大きさでやり直す)', async () => {
    const tilesOf = async (nvr: MaskNvr, mask: ReturnType<typeof plannedRectMask>) => {
      const outcome = await maskPanorama(new Uint8Array(nvr.bytes), maskPanoJob({ format: nvr.format, masks2d: [mask] }) as PanoMaskJob);
      return outcome.changed ? outcome.tiles.map((t) => t.index) : [];
    };
    // 格子のタイル(ぼかすとバイト列が必ず変わり、変えたタイルに載る)。
    const m107 = plannedRectMask('M1', [5, 15], [0, 10]);
    // 後の面の中央(前の面の k = 0 を縁にも使わない)。
    const mBack = plannedRectMask('M1', [-5, 5], [175, -175]);
    const intact = await tilesOf(await makeMaskNvr({ format: 'equirect', content: 'grid' }), m107);
    expect(intact).toEqual([11, 12, 43, 44, 75, 76, 107, 108]);
    // k = 0 だけ 16 × 16(仮定が違う → k = 11 の大きさでやり直す)。k = 0 は変えないので誤りにしない。
    expect(await tilesOf(await makeMaskNvr({ format: 'equirect', content: 'grid', tileSize: (k) => (k === 0 ? [16, 16] : undefined) }), m107)).toEqual(intact);
    // k = 0 が読めない(見出しを読めるタイルまで進む)。
    expect(await tilesOf(await makeMaskNvr({ format: 'equirect', content: 'grid', entry: (k) => (k === 0 ? Buffer.alloc(64) : undefined) }), m107)).toEqual(intact);
    // キューブの k = 0 の幅が奇数(段 0 の高さが整数にならない仮定は採らない)。
    const cubeIntact = await tilesOf(await makeMaskNvr({ format: 'cubemap', content: 'grid' }), mBack);
    expect(cubeIntact).toEqual([10, 11, 12, 13, 58, 59, 60, 61, 106, 107, 108, 109, 154, 155, 156, 157]);
    expect(await tilesOf(await makeMaskNvr({ format: 'cubemap', content: 'grid', tileSize: (k) => (k === 0 ? [9, 4] : undefined) }), mBack)).toEqual(cubeIntact);
    // 画像タイルがどれも読めなければ深度の大きさを仮定にし、変えるタイルの復号で TILE_FORMAT になる。
    const unreadable = await makeMaskNvr({ format: 'equirect', entry: (k) => (k < 128 ? Buffer.alloc(64) : undefined) });
    expect(await run(unreadable, m107)).toEqual({ code: 'TILE_FORMAT', params: { entry, index: 11 } });
  });
});

describe('UT-214 段の外の画素は、正距円筒では輪と極の向こうへ、キューブでは隣の面へ引く', () => {
  it('UT-214 a. 正距円筒 W = 512・H = 256', () => {
    const cases: [number, number, number, number][] = [
      [-1, 100, 511, 100],
      [512, 100, 0, 100],
      [10, -1, 266, 0],
      [300, -1, 44, 0],
      [10, -2, 266, 1],
      [10, 256, 266, 255],
    ];
    for (const [x, y, ex, ey] of cases) expect(wrapEquirectPixel(512, 256, x, y)).toEqual([ex, ey]);
  });

  it('UT-214 b. キューブ N = 128 の前の面の外', () => {
    expect(wrapCubePixel(128, FACE.front, 128, 64)).toEqual({ face: FACE.right, a: 0, b: 64 });
    expect(wrapCubePixel(128, FACE.front, -1, 64)).toEqual({ face: FACE.left, a: 127, b: 64 });
    expect(wrapCubePixel(128, FACE.front, 64, -1)).toEqual({ face: FACE.up, a: 64, b: 127 });
    expect(wrapCubePixel(128, FACE.front, 64, 128)).toEqual({ face: FACE.down, a: 64, b: 0 });
    // 面の中はそのまま。
    expect(wrapCubePixel(128, FACE.back, 3, 4)).toEqual({ face: FACE.back, a: 3, b: 4 });
  });
});

describe('UT-215 局所の方向は siteQuaternion で回し(局所 → サイトの R(q)、転置ではない)、原点は sitePosition にする', () => {
  const q = [Math.cos(Math.PI / 4), 0, 0, Math.sin(Math.PI / 4)] as const;
  const origin = [1, 2, 3] as const;
  const prism: Prism = {
    polygon: [
      [0.5, 6],
      [1.5, 6],
      [1.5, 8],
      [0.5, 8],
    ],
    zBottom: 2.5,
    zTop: 3.5,
    box: { min: [0.5, 6, 2.5], max: [1.5, 8, 3.5] },
  };
  const siteRay = (x: number, y: number): [number, number, number] => {
    const d = rotateByQuat(q, equirectDirection(512, 256, x, y));
    return [d[0], d[1], d[2]];
  };

  it('UT-215 a. 局所 +x の視線はサイトの (0, 1, 0) で、t_in = 4', () => {
    const d = siteRay(256, 128);
    close(d, [0, 1, 0]);
    expect(Math.abs((rayEntry(prism, origin, d) as number) - 4)).toBeLessThanOrEqual(1e-9);
  });

  it('UT-215 b・c. 局所 +y(サイトの −x)と −y(サイトの +x)の視線は当たらない', () => {
    close(siteRay(128, 128), [-1, 0, 0]);
    close(siteRay(384, 128), [1, 0, 0]);
    expect(rayEntry(prism, origin, siteRay(128, 128))).toBeNull();
    expect(rayEntry(prism, origin, siteRay(384, 128))).toBeNull();
  });

  it('UT-215 補 回転は R(q) で、転置なら向きが逆になる(z 軸まわり +90° は +x を +y へ)', () => {
    close(rotateByQuat(q, [1, 0, 0]), [0, 1, 0]);
    close(rotateByQuat([1, 0, 0, 0], unit([1, 2, 3])), unit([1, 2, 3]));
  });
});
