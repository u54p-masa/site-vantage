// パノラマのマスク(詳細設計 §4.15・§5.9・§4.19。単体試験仕様 test-unit/mask-pano.yml の UT-251〜UT-258・UT-265・UT-W77・UT-W79・UT-W80・UT-1940〜UT-1946・UT-W200・UT-W201、
// test-unit/mask-fill-voxel.yml の UT-896、test-unit/per-volume-settings.yml の UT-1103、test-unit/core-vertical-volume.yml の UT-1172)。
// 期待の画素の集合は、試験の中で光線と箱・2D マスクの式を素朴に解いて作る(本体の geometry.ts・projection.ts を使わない)。
import { beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { PanoramaMaskSession } from '../src/mask/pano-session.ts';
import { inCone, latLonOf, mask2dContains, rayEntry, sphereCone, type Cone } from '../src/mask/geometry.ts';
import {
  computeVisibility,
  depthIndexOf,
  depthLookup,
  assumeBaseTile,
  BLOCK_FOOTPRINT_CELL_PX,
  dilateVisible,
  footprintMayEnterCone,
  footprintMayEnterMask2d,
  footprintMayEnterSilhouette,
  levelOf,
  openPanorama,
  silhouettePlanes,
  isHidden,
  maskPanoramaWith,
  panoFillsOf,
  panoRanking,
  pixelDirection,
  pixelFootprint,
  type DepthImage,
  type PanoPose,
  type PixelFootprint,
} from '../src/mask/pano-mask.ts';
import { levelGeometry, rotateByQuat, type LevelGeometry } from '../src/mask/projection.ts';
import type { PlannedVolume } from '../src/mask/types.ts';
import { wrapLevelPixel } from '../src/mask/tile-blur.ts';
import type { PanoMaskJob } from '../src/mask/types.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { normalizeVolume } from '../src/mask/normalize.ts';
import { InlinePool } from '../src/workers/pool.ts';
import { timeout } from './timeout.ts';
import {
  equirectBoxHits,
  LevelTargets,
  makeMaskNvr,
  maskPanoJob,
  naiveCubeDirection,
  naiveEquirectDirection,
  pixelRect,
  plannedBoxVolume,
  plannedRectMask,
  sceneDepth,
  type MaskNvr,
  type MaskPanoJobOptions,
  type PixelSet,
  type SceneObject,
} from './synth/index.ts';

const job = (options: MaskPanoJobOptions): PanoMaskJob => maskPanoJob(options) as PanoMaskJob;

/** nvr に仕事を当てて、段ごとの対象と結果を返す。 */
async function run(nvr: MaskNvr, options: MaskPanoJobOptions) {
  const targets = new LevelTargets();
  const outcome = await maskPanoramaWith(nvr.bytes, job({ format: nvr.format, ...options }), { onTile: targets.onTile });
  return { targets, outcome };
}

const equirectNvr = (scene: readonly SceneObject[]): Promise<MaskNvr> =>
  makeMaskNvr({ format: 'equirect', depth: sceneDepth({ format: 'equirect', scene }) });

/** 集合を並べた配列(比べるため)。 */
const sorted = (set: PixelSet): string[] => [...set].sort();

/** 段の行 y の対象の列。 */
const columnsAt = (set: PixelSet, y: number): number[] =>
  [...set]
    .map((key) => key.split(':').map(Number) as [number, number, number])
    .filter(([, , py]) => py === y)
    .map(([, x]) => x)
    .sort((a, b) => a - b);

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('UT-251 隠れは深度 s が 0 でなく s < t_in − τ のときで、境目ちょうどと深度 0 は見える', () => {
  it('UT-251 a〜f', () => {
    const cases: [number, number, boolean][] = [
      [0, 0.5, false],
      [1500, 0.5, false],
      [1499, 0.5, true],
      [2000, 0, false],
      [1999, 0, true],
      [100000, 0.5, false],
    ];
    for (const [mm, tau, hidden] of cases) expect(isHidden(mm, 2, tau), `${mm} ${tau}`).toBe(hidden);
  });
});

describe('UT-252 柱の手前の壁は距離の許容 τ を超えれば隠し、深度 0 や柱より奥の壁では柱の当たる画素がすべて対象になる', () => {
  const V = plannedBoxVolume('V', [10, 11], [-0.5, 0.5], [-0.5, 0.5]);
  const expected = [0, 1, 2, 3].map((level) => sorted(equirectBoxHits(level, V.box.min, V.box.max)));

  it('UT-252 a. 平面 x = 9.5・τ 0.1 は全段の対象が空で、当たりも空', async () => {
    const { targets, outcome } = await run(await equirectNvr([{ type: 'plane', axis: 'x', value: 9.5 }]), { volumes: [V], toleranceM: 0.1 });
    for (let level = 0; level < 4; level++) expect(targets.afterOf(level).size).toBe(0);
    expect(outcome).toEqual({ changed: false, hits: { volumes: [], masks2d: [] } });
  });

  it('UT-252 b・c・d は全段の広げる前の対象が「中心の視線が V に当たる画素」と完全一致し、当たりは { V }', async () => {
    const variants: [readonly SceneObject[], number][] = [
      [[{ type: 'plane', axis: 'x', value: 9.5 }], 1.0],
      [[], 0.1],
      [[{ type: 'plane', axis: 'x', value: 20 }], 0.1],
    ];
    for (const [scene, toleranceM] of variants) {
      const { targets, outcome } = await run(await equirectNvr(scene), { volumes: [V], toleranceM });
      for (let level = 0; level < 4; level++) {
        expect(expected[level]!.length).toBeGreaterThan(0);
        expect(sorted(targets.beforeOf(level))).toEqual(expected[level]);
      }
      expect(outcome.hits).toEqual({ volumes: ['V'], masks2d: [] });
    }
  });
});

describe('UT-253 隠れはボリュームごとに持ち、見えているボリュームの近くでも隠れたボリュームだけに当たる画素は対象にしない', () => {
  it('UT-253 全段の対象が V1 に当たる画素と完全一致し、当たりは { V1 }', async () => {
    const V1 = plannedBoxVolume('V1', [2, 3], [-0.5, 0.5], [-0.5, 0.5]);
    const V2 = plannedBoxVolume('V2', [10, 11], [-5, 5], [-0.5, 0.5]);
    const { targets, outcome } = await run(await equirectNvr([{ type: 'plane', axis: 'x', value: 5 }]), { volumes: [V1, V2], marginPx: 2 });
    for (let level = 0; level < 4; level++) {
      const v1 = equirectBoxHits(level, V1.box.min, V1.box.max);
      const v2 = equirectBoxHits(level, V2.box.min, V2.box.max);
      // 最上段では V2 だけに当たる画素が V1 の近くにある(試験の前提)。
      if (level === 3) expect([...v2].some((key) => !v1.has(key))).toBe(true);
      expect(sorted(targets.beforeOf(level))).toEqual(sorted(v1));
    }
    expect(outcome.hits).toEqual({ volumes: ['V1'], masks2d: [] });
  });
});

describe('UT-254 見える深度の画素を marginPx 回 8 近傍で広げ、0・1・2 で対象がその分だけ増える', () => {
  it('UT-254 a〜c 最上段の対象は V に当たる画素のうち x ≥ 256 − 8m', async () => {
    const V = plannedBoxVolume('V', [10, 11], [-2, 2], [-0.5, 0.5]);
    const nvr = await equirectNvr([
      { type: 'box', min: [5, 0, -10], max: [5.1, 10, 10] },
      { type: 'plane', axis: 'x', value: 50 },
    ]);
    const hits = equirectBoxHits(3, V.box.min, V.box.max);
    for (const [m, from] of [
      [0, 256],
      [1, 248],
      [2, 240],
    ] as const) {
      const { targets } = await run(nvr, { volumes: [V], marginPx: m });
      const expected = [...hits].filter((key) => Number(key.split(':')[1]) >= from);
      expect(expected.length).toBeGreaterThan(0);
      expect(sorted(targets.beforeOf(3)), `marginPx ${m}`).toEqual(expected.sort());
    }
  });
});

describe('UT-255 正距円筒の 2D 矩形は画素の中心で対象を決め、1 px 広げて隣のタイルに掛かればそのタイルも変える', () => {
  let nvr: MaskNvr;
  beforeAll(async () => {
    nvr = await makeMaskNvr({ format: 'equirect' });
  });

  it('UT-255 a. 緯度 5〜15・経度 0〜10', async () => {
    const { targets, outcome } = await run(nvr, { masks2d: [plannedRectMask('M1', [5, 15], [0, 10])] });
    expect(sorted(targets.beforeOf(3))).toEqual(sorted(pixelRect(0, 242, 255, 107, 120)));
    expect(targets.changed).toEqual([11, 12, 43, 44, 75, 76, 107, 108]);
    expect(outcome.hits).toEqual({ volumes: [], masks2d: ['M1'] });
  });

  it('UT-255 b. 緯度 5〜15・経度 0.5〜10', async () => {
    const { targets, outcome } = await run(nvr, { masks2d: [plannedRectMask('M1', [5, 15], [0.5, 10])] });
    expect(sorted(targets.beforeOf(3))).toEqual(sorted(pixelRect(0, 242, 254, 107, 120)));
    expect(targets.changed).toEqual([11, 12, 43, 44, 75, 76, 107]);
    expect(outcome.hits).toEqual({ volumes: [], masks2d: ['M1'] });
  });
});

describe('UT-256 キューブの 2D 矩形は面の画素の中心の緯度経度で対象を決め、4 段のタイルを式どおりに選ぶ', () => {
  it('UT-256 緯度 −5〜5・経度 −5〜5', async () => {
    const { targets } = await run(await makeMaskNvr({ format: 'cubemap' }), { masks2d: [plannedRectMask('M1', [-5, 5], [-5, 5])] });
    // 期待の画素は素朴な式で確かめる(前の面の a・b 58〜69 の中心の緯度・経度が矩形の中、その外側の 1 画素は外)。
    const latLon = (a: number, b: number): [number, number] => {
      const d = naiveCubeDirection(128, 0, a + 0.5, b + 0.5);
      return [(Math.asin(d[2]) * 180) / Math.PI, (Math.atan2(d[1], d[0]) * 180) / Math.PI];
    };
    const inside = ([lat, lon]: [number, number]): boolean => lat >= -5 && lat <= 5 && lon >= -5 && lon <= 5;
    expect(inside(latLon(58, 58)) && inside(latLon(69, 69))).toBe(true);
    expect(inside(latLon(57, 64)) || inside(latLon(70, 64)) || inside(latLon(64, 57)) || inside(latLon(64, 70))).toBe(false);
    expect(sorted(targets.beforeOf(3))).toEqual(sorted(pixelRect(0, 58, 69, 58, 69)));
    expect(targets.changed).toEqual([2, 3, 4, 5, 50, 51, 52, 53, 98, 99, 100, 101, 146, 147, 148, 149]);
  });
});

describe('UT-257 当たりは広げる前の対象で記録し、画素の中心を 1 つも含まないマスクと円錐の空いたボリュームは当たらない', () => {
  const scene: SceneObject[] = [
    { type: 'plane', axis: 'x', value: 50 },
    { type: 'plane', axis: 'x', value: -50 },
  ];
  const M1 = plannedRectMask('M1', [-0.001, 0.001], [-0.001, 0.001]);
  const V = plannedBoxVolume('V', [-0.01, 0.01], [-0.01, 0.01], [100, 100.01]);
  const M2 = plannedRectMask('M2', [5, 15], [10, 20]);

  it('UT-257 a・b は全段の対象が空で当たりが空、c は当たりが { M2 } だけ', async () => {
    const nvr = await equirectNvr(scene);
    for (const options of [{ masks2d: [M1] }, { volumes: [V] }]) {
      const { targets, outcome } = await run(nvr, options);
      for (let level = 0; level < 4; level++) expect(targets.afterOf(level).size).toBe(0);
      expect(outcome.hits).toEqual({ volumes: [], masks2d: [] });
    }
    const { outcome } = await run(nvr, { volumes: [V], masks2d: [M1, M2] });
    expect(outcome.hits).toEqual({ volumes: [], masks2d: ['M2'] });
  });
});

describe('UT-258 柱に当たる画素の赤道の列は式どおりで、1 px の広げは左右に 1 列だけ足す', () => {
  it('UT-258 y = 127・128 の行の列', async () => {
    const V = plannedBoxVolume('V', [2, 4], [-1, 1], [-1, 1]);
    const { targets } = await run(await equirectNvr([{ type: 'plane', axis: 'x', value: 100 }]), { volumes: [V] });
    for (const y of [127, 128]) {
      expect(columnsAt(targets.beforeOf(3), y)).toEqual(range(218, 293));
      expect(columnsAt(targets.afterOf(3), y)).toEqual(range(217, 294));
    }
  });
});

describe('UT-265 nvrMask は変えるタイルが無ければ変えないの印と当たりを返し、あれば変えたタイルだけを差し替えて梱包する。符号化し直して元と同じバイト列のタイルは変えていないとする', () => {
  it('UT-265 a・b(InlinePool)', async () => {
    // 格子のタイル(ぼかすとバイト列が必ず変わる)。
    const nvr = await makeMaskNvr({ format: 'equirect', version: Buffer.from([0, 0, 2]), content: 'grid' });
    const pool = new InlinePool();
    const a = await pool.run({ kind: 'nvrMask', job: job({ masks2d: [plannedRectMask('M1', [5, 15], [0, 10])] }), bytes: nvr.bytes });
    expect(a.kind).toBe('nvrMask');
    if (a.kind !== 'nvrMask' || !a.changed) throw new Error('変えたはず');
    const changed = [11, 12, 43, 44, 75, 76, 107, 108];
    expect(a.tiles.map((t) => t.index)).toEqual(changed);
    expect(a.tiles[0]).toEqual({ index: 11, level: 0, face: null, row: 1, col: 3 });
    expect(a.hits).toEqual({ volumes: [], masks2d: ['M1'] });
    // 4. gaussian の結果の塗った色は空。
    expect(a.fills).toEqual([]);
    const packed = NvrArchive.parse(Buffer.from(a.bytes), 'equirect');
    expect([...packed.version]).toEqual([0, 0, 2]);
    // 変えたタイル以外(深度の 32 エントリを含む)は元のバイト列のまま。
    expect(packed.entries).toHaveLength(160);
    packed.entries.forEach((e, k) => {
      expect(e.data.equals(nvr.entries[k] as Buffer), `k ${k}`).toBe(!changed.includes(k));
    });

    const b = await pool.run({ kind: 'nvrMask', job: job({ masks2d: [plannedRectMask('M1', [-0.001, 0.001], [-0.001, 0.001])] }), bytes: nvr.bytes });
    expect(b).toEqual({ kind: 'nvrMask', changed: false, hits: { volumes: [], masks2d: [] } });
    expect('bytes' in b).toBe(false);
    await pool.close();
  });

  it('UT-265 c. 符号化し直したバイト列が元と同じタイルは変えていないとし、全部同じなら変えないの印と当たりを返す', async () => {
    const M1 = plannedRectMask('M1', [5, 15], [0, 10]);
    // (128, 128, 128) の単色を fill で塗っても、同じ設定で符号化し直したバイト列は元と同じ。
    const same = await makeMaskNvr({ format: 'equirect', content: 'solid', solidColor: [128, 128, 128] });
    expect(await maskPanoramaWith(same.bytes, job({ masks2d: [M1], method: 'fill' }))).toEqual({
      changed: false,
      hits: { volumes: [], masks2d: ['M1'] },
    });
    // k = 107 だけ格子にすると、変えたタイルは k = 107 だけで、ほかは元のバイト列のまま。
    const { default: sharp } = await import('sharp');
    const grid = Buffer.alloc(64 * 64 * 3);
    for (let i = 0; i < 64 * 64; i++) grid.fill(((i % 64) + Math.floor(i / 64)) % 2 === 0 ? 255 : 0, i * 3, i * 3 + 3);
    const gridJpeg = await sharp(grid, { raw: { width: 64, height: 64, channels: 3 } })
      .jpeg({ quality: 92, progressive: false, chromaSubsampling: '4:2:0' })
      .toBuffer();
    const mixed = await makeMaskNvr({ format: 'equirect', content: 'solid', solidColor: [128, 128, 128], entry: (k) => (k === 107 ? gridJpeg : undefined) });
    const outcome = await maskPanoramaWith(mixed.bytes, job({ masks2d: [M1], method: 'fill' }));
    if (!outcome.changed) throw new Error('k = 107 を変えたはず');
    expect(outcome.tiles.map((t) => t.index)).toEqual([107]);
    expect(outcome.hits).toEqual({ volumes: [], masks2d: ['M1'] });
    // 4. fill(fillColor は省く)の結果の塗った色は既定の灰色。
    expect(outcome.fills).toEqual([{ ids: ['M1'], rgb: [128, 128, 128] }]);
    NvrArchive.parse(Buffer.from(outcome.bytes), 'equirect').entries.forEach((e, k) => {
      expect(e.data.equals(mixed.entries[k] as Buffer), `k ${k}`).toBe(k !== 107);
    });
  });

  it('UT-265 補 ボリュームも 2D マスクも無い仕事は変えない', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect' });
    expect(await maskPanoramaWith(nvr.bytes, job({}))).toEqual({ changed: false, hits: { volumes: [], masks2d: [] } });
  });
});

describe('UT-W77 余裕の広げは深度の画素で輪・極の向こう・隣の面へ広がる', () => {
  const equirect = { format: 'equirect', width: 64, height: 32 } as const;
  const cube = { format: 'cubemap', width: 32, height: 32 } as const;
  const setOf = (geometry: { width: number; height: number }, faces: number, pixels: readonly [number, number, number][]): Uint8Array => {
    const out = new Uint8Array(faces * geometry.width * geometry.height);
    for (const [f, x, y] of pixels) out[(f * geometry.height + y) * geometry.width + x] = 1;
    return out;
  };
  const pixelsOf = (geometry: { width: number; height: number }, values: Uint8Array): string[] => {
    const out: string[] = [];
    values.forEach((v, i) => {
      if (v === 0) return;
      const plane = geometry.width * geometry.height;
      const f = Math.floor(i / plane);
      const r = i % plane;
      out.push(`${f}:${r % geometry.width}:${Math.floor(r / geometry.width)}`);
    });
    return out.sort();
  };
  const keys = (face: number, xs: readonly number[], ys: readonly number[]): string[] => xs.flatMap((x) => ys.map((y) => `${face}:${x}:${y}`));

  it('UT-W77 a. 正距円筒 (10, 0)・marginPx 1 は極の向こう (41..43, 0) へ', () => {
    const out = dilateVisible(equirect, setOf(equirect, 1, [[0, 10, 0]]), 1);
    expect(pixelsOf(equirect, out)).toEqual([...keys(0, [9, 10, 11], [0, 1]), ...keys(0, [41, 42, 43], [0])].sort());
  });

  it('UT-W77 b・c. 正距円筒 (0, 10)・marginPx 1・2 は輪の向こうへ', () => {
    const b = dilateVisible(equirect, setOf(equirect, 1, [[0, 0, 10]]), 1);
    expect(pixelsOf(equirect, b)).toEqual(keys(0, [63, 0, 1], [9, 10, 11]).sort());
    const c = dilateVisible(equirect, setOf(equirect, 1, [[0, 0, 10]]), 2);
    expect(pixelsOf(equirect, c)).toEqual(keys(0, [62, 63, 0, 1, 2], [8, 9, 10, 11, 12]).sort());
  });

  it('UT-W77 d. キューブの前の面 (31, 16)・marginPx 1 は右の面 (0, 15..17) へ', () => {
    const out = dilateVisible(cube, setOf(cube, 6, [[0, 31, 16]]), 1);
    expect(pixelsOf(cube, out)).toEqual([...keys(0, [30, 31], [15, 16, 17]), ...keys(3, [0], [15, 16, 17])].sort());
  });

  it('UT-W77 補 marginPx 0 は入力と同じで、入力を書き換えない', () => {
    const input = setOf(equirect, 1, [[0, 5, 5]]);
    expect(pixelsOf(equirect, dilateVisible(equirect, input, 0))).toEqual(['0:5:5']);
    dilateVisible(equirect, input, 2);
    expect(pixelsOf(equirect, input)).toEqual(['0:5:5']);
  });
});

/** 段の画素 (face, x, y) の中心の局所座標の方向(本体の式を使わない素朴な式)。 */
const centerDirection = (geometry: LevelGeometry, face: number, x: number, y: number): readonly [number, number, number] =>
  geometry.format === 'equirect'
    ? naiveEquirectDirection(geometry.width, geometry.height, x + 0.5, y + 0.5)
    : naiveCubeDirection(geometry.width, face, x + 0.5, y + 0.5);

const angleOf = (a: readonly number[], b: readonly number[]): number => {
  const dot = (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / (Math.hypot(a[0]!, a[1]!, a[2]!) * Math.hypot(b[0]!, b[1]!, b[2]!));
  return Math.acos(Math.min(1, Math.max(-1, dot)));
};

/** 段の全タイルについて、周り 1 px を含む範囲の画素(段の外は §4.13 の引き方で引いた先)と外接円を返す。 */
function tilesWithFootprints(geometry: LevelGeometry): { readonly footprint: PixelFootprint; readonly pixels: readonly [number, number, number][] }[] {
  const out: { footprint: PixelFootprint; pixels: [number, number, number][] }[] = [];
  const faces = geometry.format === 'equirect' ? 1 : 6;
  const { tileWidth: tw, tileHeight: th } = geometry;
  for (let face = 0; face < faces; face++) {
    for (let top = 0; top < geometry.height; top += th) {
      for (let left = 0; left < geometry.width; left += tw) {
        const pixels: [number, number, number][] = [];
        for (let j = -1; j <= th; j++) {
          for (let i = -1; i <= tw; i++) {
            const p = wrapLevelPixel(geometry, face, left + i, top + j);
            pixels.push([p.face, p.x, p.y]);
          }
        }
        out.push({ footprint: pixelFootprint(geometry, face, left - 1, top - 1, left + tw + 1, top + th + 1), pixels });
      }
    }
  }
  return out;
}

describe('UT-W79 外接円は範囲の画素の方向をすべて含み、入り得ないと判定した円錐・2D マスクには範囲のどの画素も入らない', () => {
  const geometries: LevelGeometry[] = [
    levelGeometry('equirect', 0, 8, 8),
    levelGeometry('equirect', 1, 16, 16),
    levelGeometry('cubemap', 0, 8, 4),
    levelGeometry('cubemap', 1, 16, 8),
  ];
  let seed = 7;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  it('UT-W79 a. 周り 1 px を含む範囲(段の外は引いた先)の画素の中心の方向は、外接円の中心から半径以内', () => {
    for (const geometry of geometries) {
      for (const { footprint, pixels } of tilesWithFootprints(geometry)) {
        for (const [face, x, y] of pixels) expect(angleOf(footprint.center, centerDirection(geometry, face, x, y))).toBeLessThanOrEqual(footprint.radius);
      }
    }
  });

  it('UT-W79 b. 入り得ないとした円錐には範囲のどの画素の方向も入らない(間引きが起きることも確かめる)', () => {
    let culled = 0;
    for (const geometry of geometries) {
      const tiles = tilesWithFootprints(geometry);
      for (let n = 0; n < 40; n++) {
        const center: [number, number, number] = [random() * 20 - 10, random() * 20 - 10, random() * 20 - 10];
        const cone: Cone = sphereCone({ center, radius: random() * 3 }, [0, 0, 0]);
        for (const { footprint, pixels } of tiles) {
          if (footprintMayEnterCone(cone, footprint.center, footprint.radius)) continue;
          culled++;
          for (const [face, x, y] of pixels) expect(inCone(cone, centerDirection(geometry, face, x, y))).toBe(false);
        }
      }
    }
    expect(culled).toBeGreaterThan(0);
  });

  it('UT-W79 c. 入り得ないとした 2D マスク(rect・±180° をまたぐ rect・polygon)には範囲のどの画素の緯度経度も入らない', () => {
    const masks = [
      plannedRectMask('A', [0, 20], [0, 20]),
      plannedRectMask('B', [-40, -30], [170, -170]),
      plannedRectMask('C', [80, 90], [-180, 180]),
      { id: 'D', type: 'polygon' as const, points: [[20, 30], [40, 35], [35, 60], [20, 55]] as [number, number][], panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } },
      { id: 'E', type: 'polygon' as const, points: [[-10, 170], [10, 175], [5, 190]] as [number, number][], panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } },
    ];
    let culled = 0;
    for (const geometry of geometries) {
      for (const { footprint, pixels } of tilesWithFootprints(geometry)) {
        for (const mask of masks) {
          if (footprintMayEnterMask2d(mask, footprint)) continue;
          culled++;
          for (const [face, x, y] of pixels) {
            const [lat, lon] =
              geometry.format === 'equirect'
                ? [90 - ((y + 0.5) / geometry.height) * 180, 180 - ((x + 0.5) / geometry.width) * 360]
                : latLonOf(centerDirection(geometry, face, x, y));
            expect(mask2dContains(mask, lat, lon)).toBe(false);
          }
        }
      }
    }
    expect(culled).toBeGreaterThan(0);
  });
});

describe('UT-W80 円錐の小さいボリュームと狭い 2D マスクは、外接円で間引いた範囲を画素ごとに判定しない', () => {
  it('UT-W80 a. 遠い小さなボリュームと 2D マスクで、画素ごとに判定するのは隠れの最上段の画素の 1/20 未満・最上段のタイルの 1/3 未満で、対象は素朴な式と一致', async () => {
    const V = plannedBoxVolume('V', [20, 21], [-0.5, 0.5], [-0.5, 0.5]);
    const M = plannedRectMask('M', [5, 15], [100, 110]);
    const nvr = await equirectNvr([{ type: 'plane', axis: 'x', value: 100 }]);
    const examined = { visibility: 0, tile: 0, tiles: 0, examinedTiles: 0 };
    const targets = new LevelTargets();
    await maskPanoramaWith(nvr.bytes, job({ format: 'equirect', volumes: [V], masks2d: [M] }), {
      onTile: targets.onTile,
      onExamined: (stage, pixels) => {
        examined[stage] += pixels;
        if (stage === 'tile') {
          // タイルは段の昇順に 32 枚ずつ来るので、最上段(段 3)は 97 枚目から。
          if (examined.tiles >= 96 && pixels > 0) examined.examinedTiles++;
          examined.tiles++;
        }
      },
    });
    // 最上段は 512 × 256 画素、タイルは 4 段 × 32 枚。
    expect(examined.visibility).toBeGreaterThan(0);
    expect(examined.visibility).toBeLessThan((512 * 256) / 20);
    expect(examined.tiles).toBe(128);
    expect(examined.examinedTiles).toBeGreaterThan(0);
    expect(examined.examinedTiles).toBeLessThan(32 / 3);
    const expected = new Set(equirectBoxHits(3, V.box.min, V.box.max));
    const volumeCount = expected.size;
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 512; x++) {
        const lat = 90 - ((y + 0.5) / 256) * 180;
        const lon = 180 - ((x + 0.5) / 512) * 360;
        if (lat >= 5 && lat <= 15 && lon >= 100 && lon <= 110) expected.add(`0:${x}:${y}`);
      }
    }
    expect(volumeCount).toBeGreaterThan(0);
    expect(expected.size).toBeGreaterThan(volumeCount);
    expect(sorted(targets.beforeOf(3))).toEqual(sorted(expected));
  });
});

/** 隠れの定義どおりの見えの印: 最上段の全画素の t_in を深度の画素ごとの最小へ集め、隠れを判定して広げる(打ち切りも表も使わない)。 */
function naiveVisibility(pose: PanoPose, volumes: readonly PlannedVolume[], top: LevelGeometry, depth: DepthImage, toleranceM: number, marginPx: number) {
  const faces = top.format === 'equirect' ? 1 : 6;
  return volumes.flatMap((volume, index) => {
    const cone = sphereCone(volume.sphere, pose.sitePosition);
    const nearest = new Float32Array(depth.values.length).fill(Number.POSITIVE_INFINITY);
    let seen = false;
    for (let f = 0; f < faces; f++) {
      for (let y = 0; y < top.height; y++) {
        for (let x = 0; x < top.width; x++) {
          const dir = rotateByQuat(pose.siteQuaternion, pixelDirection(top, f, x, y));
          if (!inCone(cone, dir)) continue;
          seen = true;
          const t = rayEntry(volume, pose.sitePosition, dir);
          const at = depthIndexOf(top, depth.geometry, f, x, y);
          if (t !== null && t < (nearest[at] as number)) nearest[at] = t;
        }
      }
    }
    if (!seen) return [];
    const visible = new Uint8Array(depth.values.length);
    nearest.forEach((t, n) => {
      if (t !== Number.POSITIVE_INFINITY && !isHidden(depth.values[n] as number, t, toleranceM)) visible[n] = 1;
    });
    return [{ index, visible: dilateVisible(depth.geometry, visible, marginPx) }];
  });
}

describe('UT-W200 見えの印は、深度の画素が見えると決まった後の画素を飛ばしても、全画素の t_in を集めた定義どおりの印と一致する', () => {
  // 乱数の深度(0 = 距離なしを含む)で、見える・隠れる深度の画素が混ざるようにする。
  let seed = 11;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const depthOf = (geometry: DepthImage['geometry']): DepthImage => {
    const faces = geometry.format === 'equirect' ? 1 : 6;
    const values = new Uint32Array(faces * geometry.width * geometry.height);
    for (let n = 0; n < values.length; n++) values[n] = random() < 0.1 ? 0 : Math.floor(random() * 4000);
    return { geometry, values };
  };
  const pose: PanoPose = { sitePosition: [0.3, -0.2, 1.1], siteQuaternion: [0.9238795, 0.1, -0.2, 0.3] };
  const volumes = [
    plannedBoxVolume('Vc', [0.1, 0.5], [-0.4, 0], [0.9, 1.3]),
    plannedBoxVolume('V1', [1.5, 2.5], [-1, 1], [0, 2]),
    plannedBoxVolume('V2', [-3, -2.2], [0.5, 1.5], [0.5, 1]),
    plannedBoxVolume('V3', [10, 11], [10, 11], [5, 6]),
  ] as unknown as PlannedVolume[];
  const cases = [
    { name: 'キューブ(深度 1 面 16、最上段 1 面 128)', top: levelGeometry('cubemap', 3, 64, 32), depth: levelGeometry('cubemap', 0, 8, 4) },
    { name: '正距円筒(深度 64 × 32、最上段 192 × 96)', top: levelGeometry('equirect', 3, 24, 24), depth: levelGeometry('equirect', 0, 8, 8) },
  ];

  for (const { name, top, depth: depthGeometry } of cases) {
    it(`UT-W200 ${name}: カメラを囲む Vc・近い V1・後ろの V2・遠い V3 を同時に、marginPx 0・1、τ 0・0.05`, () => {
      const depth = depthOf(depthGeometry);
      let mixed = 0;
      for (const marginPx of [0, 1]) {
        for (const toleranceM of [0, 0.05]) {
          const got = computeVisibility(pose, volumes, { marginPx, toleranceM }, top, depth).map((v) => ({ index: v.index, visible: v.visible }));
          const want = naiveVisibility(pose, volumes, top, depth, toleranceM, marginPx);
          expect(got.map((v) => v.index)).toEqual(want.map((v) => v.index));
          got.forEach((v, i) => expect(Buffer.from(v.visible).equals(Buffer.from((want[i] as { visible: Uint8Array }).visible))).toBe(true));
          // 意味のある比較であること: 見える深度の画素と隠れる(見えない)深度の画素の両方を持つボリュームがある。
          for (const v of want) if (v.visible.includes(0) && v.visible.includes(1)) mixed++;
        }
      }
      expect(mixed).toBeGreaterThan(0);
    });
  }
});

// 近い柱の重ね表示の高速化(詳細設計 §4.15 の見込む面)。カメラが背の高い柱の外接球の中にあり、柱の外にいる形で確かめる。
const NEAR_POSE: PanoPose = { sitePosition: [0, 0, 0], siteQuaternion: [0.9238795, 0.1, -0.2, 0.3] };
const FLAT_FIELDS = { name: 'x', pointCloud: { method: 'cut' }, panorama: { method: 'blur' } };
/** 見込む面を確かめる柱: 水平(回転した矩形・凹の多角形)・垂直・自由。どれもカメラ (0, 0, 0) の外で、頂点の凸包の外。 */
const silhouetteVolumes = (): [string, PlannedVolume][] => {
  const u = [Math.cos(0.5), Math.sin(0.5), 0];
  const volumes = {
    '回転した矩形の高い柱': { id: 'R', zBottom: -3, zTop: 0.5, shape: { type: 'rect', center: [1.5, 0.3], width: 1, depth: 1, rotationDeg: 30 } },
    '凹の多角形の高い柱': { id: 'L', zBottom: -3, zTop: 0.5, shape: { type: 'polygon', points: [[1, -1], [2.5, -1], [2.5, 1], [2, 1], [2, -0.3], [1, -0.3]] } },
    'カメラより下の低い柱': { id: 'B', zBottom: -3, zTop: -1, shape: { type: 'rect', center: [0.2, 0.1], width: 0.2, depth: 0.2, rotationDeg: 0 } },
    '垂直の面': { id: 'V', zBottom: -0.1, zTop: 0.1, orientation: 'vertical', plane: { origin: [1, 0.5], headingDeg: 37 }, shape: { type: 'rect', center: [0, 0], width: 1.5, depth: 2.5, rotationDeg: 0 } },
    '自由の面': { id: 'F', zBottom: -0.2, zTop: 0.2, orientation: 'free', plane: { origin: [-1, 1, 0], u, w: [0, 0, 1] }, shape: { type: 'rect', center: [0, 0], width: 1.2, depth: 2.4, rotationDeg: 10 } },
  };
  return Object.entries(volumes).map(([name, v]) => [name, normalizeVolume({ ...FLAT_FIELDS, ...v } as never) as PlannedVolume]);
};
const LEVEL_128 = levelGeometry('cubemap', 3, 64, 32);
const eachDirection = (visit: (dir: readonly [number, number, number]) => void): void => {
  for (let f = 0; f < 6; f++) {
    for (let y = 0; y < LEVEL_128.height; y++) {
      for (let x = 0; x < LEVEL_128.width; x++) visit(pixelDirection(LEVEL_128, f, x, y));
    }
  }
};

describe('UT-1940 見込む面は、柱に当たる視線をすべて内側に残し、当たらない視線の一部を外へ出す', () => {
  it.each(silhouetteVolumes())('UT-1940 %s', (_name, volume) => {
    const origin = NEAR_POSE.sitePosition;
    const planes = silhouettePlanes(volume, origin);
    expect(planes.length).toBeGreaterThanOrEqual(3);
    planes.forEach((n) => expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 9));
    let hits = 0;
    let outside = 0;
    eachDirection((dir) => {
      const isOut = planes.some((n) => n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] < 0);
      if (rayEntry(volume, origin, dir) !== null) {
        hits++;
        if (isOut) expect.fail('当たる視線が見込む面の外に出た');
      } else if (isOut) outside++;
    });
    expect(hits).toBeGreaterThan(0);
    // 全 98,304 方向の半分以上を外へ出せる(間引きが働く)。
    expect(outside).toBeGreaterThan(98304 / 2);
  });
});

describe('UT-1941 カメラが局所の外接箱の中(余裕 1 mm を含む)なら見込む面を返さない', () => {
  const box = normalizeVolume({ ...FLAT_FIELDS, id: 'B', zBottom: 0, zTop: 2, shape: { type: 'rect', center: [0, 0], width: 2, depth: 2, rotationDeg: 0 } } as never) as PlannedVolume;
  const notch = normalizeVolume({ ...FLAT_FIELDS, id: 'L', zBottom: 0, zTop: 2, shape: { type: 'polygon', points: [[0, 0], [4, 0], [4, 4], [3, 4], [3, 1], [0, 1]] } } as never) as PlannedVolume;
  const cases: [string, PlannedVolume, [number, number, number], boolean][] = [
    ['柱の中', box, [0, 0, 1], true],
    ['面の 0.5 mm 外', box, [1.0005, 0, 1], true],
    ['面の 2 mm 外', box, [1.002, 0, 1], false],
    ['上面の 0.5 mm 上', box, [0, 0, 2.0005], true],
    ['上面の 2 mm 上', box, [0, 0, 2.002], false],
    ['凹の多角形の切り欠きの中(柱の外で凸包の中)', notch, [1, 3, 1], true],
  ];
  it.each(cases)('UT-1941 %s', (_name, volume, origin, empty) => {
    expect(silhouettePlanes(volume, origin).length === 0).toBe(empty);
  });
});

describe('UT-1942 外接円が見込む面に入り得るかの境界', () => {
  const planes: [number, number, number][] = [[1, 0, 0]];
  const toward = (deg: number, scale = 1): [number, number, number] => [scale * Math.cos((deg * Math.PI) / 180), scale * Math.sin((deg * Math.PI) / 180), 0];
  it('UT-1942 面が無ければ入り得る・面の内側は入り得る・半径が届かない外側は入り得ない・半径が届く外側は入り得る', () => {
    expect(footprintMayEnterSilhouette([], [-1, 0, 0], 0)).toBe(true);
    expect(footprintMayEnterSilhouette(planes, toward(80), 0)).toBe(true);
    expect(footprintMayEnterSilhouette(planes, toward(100), (9 * Math.PI) / 180)).toBe(false);
    expect(footprintMayEnterSilhouette(planes, toward(100), (11 * Math.PI) / 180)).toBe(true);
  });
  it('UT-1942 中心の長さに依らない・半径が 90° 以上なら真・面が 1 つでも外なら偽', () => {
    expect(footprintMayEnterSilhouette(planes, toward(100, 37), (9 * Math.PI) / 180)).toBe(false);
    expect(footprintMayEnterSilhouette(planes, toward(100, 37), (11 * Math.PI) / 180)).toBe(true);
    expect(footprintMayEnterSilhouette(planes, [-1, 0, 0], Math.PI / 2)).toBe(true);
    expect(footprintMayEnterSilhouette([[0, 1, 0], [1, 0, 0]], toward(135), 0.1)).toBe(false);
  });
});

describe('UT-1943 見込む面で間引いても、見えの印は全画素を求めた定義どおりの印とビット単位で同じ', () => {
  let seed = 23;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const noisyDepth = (geometry: DepthImage['geometry']): DepthImage => {
    const values = new Uint32Array((geometry.format === 'equirect' ? 1 : 6) * geometry.width * geometry.height);
    for (let n = 0; n < values.length; n++) values[n] = random() < 0.1 ? 0 : Math.floor(random() * 4000);
    return { geometry, values };
  };
  const named = silhouetteVolumes();
  const levels = [
    { name: 'キューブ', top: LEVEL_128, depth: levelGeometry('cubemap', 0, 8, 4) },
    { name: '正距円筒', top: levelGeometry('equirect', 3, 24, 24), depth: levelGeometry('equirect', 0, 8, 8) },
  ];
  for (const { name, top, depth: geometry } of levels) {
    it(`UT-1943 ${name}: 柱ごとと全部同時、カメラを囲む柱・遠い柱・当たる画素の無い細い柱を混ぜて`, () => {
      const around = plannedBoxVolume('Around', [-0.2, 0.2], [-0.2, 0.2], [-1, 1]) as unknown as PlannedVolume;
      const far = plannedBoxVolume('Far', [10, 11], [10, 11], [5, 6]) as unknown as PlannedVolume;
      const needle = plannedBoxVolume('Needle', [5, 5.0001], [0.0213, 0.0214], [-3, 3]) as unknown as PlannedVolume;
      const sets = [...named.map(([, v]) => [v]), [...named.map(([, v]) => v), around, far, needle], [needle]];
      for (const volumes of sets) {
        const depth = noisyDepth(geometry);
        for (const occlusion of [{ marginPx: 0, toleranceM: 0 }, { marginPx: 1, toleranceM: 0.05 }]) {
          const got = computeVisibility(NEAR_POSE, volumes, occlusion, top, depth);
          const want = naiveVisibility(NEAR_POSE, volumes, top, depth, occlusion.toleranceM, occlusion.marginPx);
          expect(got.map((v) => v.index)).toEqual(want.map((v) => v.index));
          got.forEach((v, i) => expect(Buffer.from(v.visible).equals(Buffer.from((want[i] as { visible: Uint8Array }).visible))).toBe(true));
        }
      }
    });
  }
});

describe('UT-1944 カメラが外接球の中で柱の外なら、見えの段で画素ごとに判定するのは最上段の一部だけ(近い柱の遅さの番人)', () => {
  it('UT-1944 円錐は全周なのに、判定する画素は全画素の 1/2 未満。カメラを囲む柱の分は間引かない', () => {
    const [, tall] = silhouetteVolumes()[0] as [string, PlannedVolume];
    expect(sphereCone(tall.sphere, NEAR_POSE.sitePosition).all).toBe(true);
    const depth: DepthImage = { geometry: levelGeometry('cubemap', 0, 8, 4), values: new Uint32Array(6 * 16 * 16).fill(10000) };
    const examinedOf = (volumes: readonly PlannedVolume[]): number => {
      let examined = 0;
      computeVisibility(NEAR_POSE, volumes, { marginPx: 0, toleranceM: 0.1 }, LEVEL_128, depth, { onExamined: (_stage, pixels) => (examined += pixels) });
      return examined;
    };
    const all = 6 * 128 * 128;
    expect(examinedOf([tall])).toBeGreaterThan(0);
    expect(examinedOf([tall])).toBeLessThan(all / 2);
    expect(examinedOf([plannedBoxVolume('Around', [-0.2, 0.2], [-0.2, 0.2], [-1, 1]) as unknown as PlannedVolume])).toBe(all);
  });
});

describe('UT-1945 見込む面で区画を飛ばしても、重ね表示の区分は素朴に求めた区分と同じ', () => {
  const entry = 'd0/pano/00000.nvr';
  const scene: SceneObject[] = [{ type: 'plane', axis: 'x', value: 1.8 }];
  for (const format of ['cubemap', 'equirect'] as const) {
    it.each(silhouetteVolumes())(`UT-1945 ${format} %s`, async (_name, volume) => {
      const nvr = await makeMaskNvr({ format, depth: sceneDepth({ format, scene }) });
      const occlusion = { marginPx: 1, toleranceM: 0.05 };
      const session = await PanoramaMaskSession.open(nvr.bytes, format, entry, NEAR_POSE);
      const result = await session.overlay([volume], occlusion, { level: 2, coarse: false });
      const opened = await openPanorama(nvr.bytes, format, entry);
      const base = await assumeBaseTile(opened.decoder, opened.format, opened.depth.geometry);
      const top = levelOf(format, base, 3);
      const geometry = levelOf(format, base, 2);
      const visible = (naiveVisibility(NEAR_POSE, [volume], top, opened.depth, occlusion.toleranceM, occlusion.marginPx)[0] as { visible: Uint8Array }).visible;
      const want: string[] = [];
      for (let f = 0; f < (format === 'equirect' ? 1 : 6); f++) {
        for (let y = 0; y < geometry.height; y++) {
          for (let x = 0; x < geometry.width; x++) {
            const dir = rotateByQuat(NEAR_POSE.siteQuaternion, pixelDirection(geometry, f, x, y));
            if (rayEntry(volume, NEAR_POSE.sitePosition, dir) === null) continue;
            want.push(`${f}:${x}:${y}:${visible[depthIndexOf(geometry, opened.depth.geometry, f, x, y)] === 0 ? 2 : 1}`);
          }
        }
      }
      const got: string[] = [];
      for (const rect of (result.volumes[0] as (typeof result.volumes)[number]).rects) {
        for (let y = 0; y < rect.height; y++) {
          for (let x = 0; x < rect.width; x++) {
            const c = rect.classes[y * rect.width + x] as number;
            if (c !== 0) got.push(`${rect.face}:${rect.x + x}:${rect.y + y}:${c}`);
          }
        }
      }
      expect(want.length).toBeGreaterThan(0);
      expect(got.sort()).toEqual(want.sort());
    });
  }
});

describe('UT-1946 区画の粗い格子の外接円も、範囲の全画素の方向を含む', () => {
  const cases = [
    { name: 'キューブの面', geometry: LEVEL_128, face: 3 },
    { name: '正距円筒の極の近く', geometry: levelGeometry('equirect', 3, 24, 24), face: 0 },
  ];
  it.each(cases)('UT-1946 $name', ({ geometry, face }) => {
    const block = 32;
    expect(BLOCK_FOOTPRINT_CELL_PX).toBe(16);
    const footprint = pixelFootprint(geometry, face, 0, 0, block, block, BLOCK_FOOTPRINT_CELL_PX);
    const c = footprint.center;
    for (let y = 0; y < block; y++) {
      for (let x = 0; x < block; x++) {
        const d = pixelDirection(geometry, face, x, y);
        const cross = Math.hypot(c[1] * d[2] - c[2] * d[1], c[2] * d[0] - c[0] * d[2], c[0] * d[1] - c[1] * d[0]);
        expect(Math.atan2(cross, c[0] * d[0] + c[1] * d[1] + c[2] * d[2])).toBeLessThanOrEqual(footprint.radius);
      }
    }
  });
});

describe('UT-W201 段の画素 → 深度の画素の番号の表は、全画素で depthIndexOf と同じ番号を引く', () => {
  it('UT-W201 割り切れる比(キューブ 128 / 16・正距円筒 192 × 96 / 64 × 32)と割り切れない比(キューブ 24 / 16・正距円筒 40 × 20 / 64 × 32)', () => {
    const pairs = [
      [levelGeometry('cubemap', 3, 64, 32), levelGeometry('cubemap', 0, 8, 4)],
      [levelGeometry('equirect', 3, 24, 24), levelGeometry('equirect', 0, 8, 8)],
      [levelGeometry('cubemap', 1, 12, 6), levelGeometry('cubemap', 0, 8, 4)],
      [levelGeometry('equirect', 0, 5, 5), levelGeometry('equirect', 0, 8, 8)],
    ] as const;
    for (const [geometry, depth] of pairs) {
      const { faceSize, rows, columns } = depthLookup(geometry, depth);
      const faces = geometry.format === 'equirect' ? 1 : 6;
      for (let f = 0; f < faces; f++) {
        for (let y = 0; y < geometry.height; y++) {
          for (let x = 0; x < geometry.width; x++) {
            expect(f * faceSize + (rows[y] as number) + (columns[x] as number)).toBe(depthIndexOf(geometry, depth, f, x, y));
          }
        }
      }
    }
  });
});

describe('UT-896 パノラマの fill の average は最上段の対象の画素(1 px 広げた後)の元の色の平均 1 色を全段に使い、最上段に対象が無ければ灰色', () => {
  /** 画像タイル k を、タイルごとに違う 2 色の 1 画素ごとの格子にした jpeg(段 l のタイルは 8・2^l 角)。 */
  const checker = async (k: number): Promise<Buffer> => {
    const size = 8 * 2 ** Math.floor(k / 32);
    const a = [(k * 7) % 256, 40, 200];
    const b = [255 - ((k * 3) % 256), 190, 15];
    const raw = Buffer.alloc(size * size * 3);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set((x + y) % 2 === 0 ? a : b, (y * size + x) * 3);
    return sharp(raw, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
  };
  let nvr: MaskNvr;
  beforeAll(async () => {
    const tiles = new Map<number, Buffer>();
    for (let k = 0; k < 128; k++) tiles.set(k, await checker(k));
    nvr = await makeMaskNvr({ format: 'equirect', entry: (k) => tiles.get(k) });
  });

  const runFill = async (mask: ReturnType<typeof plannedRectMask>) => {
    const targets = new LevelTargets();
    const pixels = new Map<number, Buffer>();
    const options = { format: nvr.format, masks2d: [mask], method: 'fill' as const, fillColor: 'average' };
    const outcome = await maskPanoramaWith(nvr.bytes, job(options), { onTile: targets.onTile, onPixels: (k, p) => pixels.set(k, Buffer.from(p)) });
    return { targets, pixels, outcome, options };
  };
  /** 段の対象の画素がどれも color か。 */
  const expectPainted = (r: Awaited<ReturnType<typeof runFill>>, color: readonly number[]): number => {
    let n = 0;
    for (const k of r.targets.changed) {
      const tile = r.targets.tiles.get(k);
      const p = r.pixels.get(k);
      if (tile === undefined || p === undefined) throw new Error(`k ${k}`);
      tile.after.forEach((t, i) => {
        if (t === 0) return;
        n++;
        expect([...p.subarray(i * 3, i * 3 + 3)], `k ${k}`).toEqual([...color]);
      });
    }
    return n;
  };

  it('UT-896 a. 平均色は最上段の対象の元の色の和 ÷ 数をチャネルごとに四捨五入した値で、どの段の対象もその色。preview のタイルは梱包したエントリと一致する', async () => {
    const mask = plannedRectMask('M1', [5, 15], [0, 10]);
    const r = await runFill(mask);
    const sum = [0, 0, 0];
    let count = 0;
    for (const [k, tile] of r.targets.tiles) {
      if (tile.level !== 3) continue;
      if (!tile.after.some((t) => t !== 0)) continue;
      const { data } = await sharp(nvr.entries[k] as Buffer).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
      tile.after.forEach((t, i) => {
        if (t === 0) return;
        for (let c = 0; c < 3; c++) sum[c]! += data[i * 3 + c] as number;
        count++;
      });
    }
    expect(count).toBeGreaterThan(0);
    const expected = sum.map((v) => Math.floor(v / count + 0.5));
    if (!r.outcome.changed) throw new Error('変えたはず');
    expect(r.outcome.fills).toEqual([{ ids: [mask.id], rgb: expected }]);
    expect(expectPainted(r, expected)).toBeGreaterThan(count);
    expect(new Set(r.targets.changed.map((k) => Math.floor(k / 32)))).toEqual(new Set([0, 1, 2, 3]));

    const session = await PanoramaMaskSession.open(nvr.bytes, 'equirect', 'd0/pano/00000.nvr', { sitePosition: [0, 0, 0], siteQuaternion: [1, 0, 0, 0] });
    const j = job(r.options);
    const tiles = await session.preview([], j.masks2d, j.settings);
    expect(tiles.length).toBeGreaterThan(0);
    const packed = NvrArchive.parse(Buffer.from(r.outcome.bytes), 'equirect');
    for (const tile of tiles) expect(tile.data.equals(packed.entries[tile.index]!.data), `k ${tile.index}`).toBe(true);
  });

  it('UT-896 b. 最上段に対象が無い(段 0 の画素の中心だけを含む)矩形は灰色で塗り、結果の塗った色が [128, 128, 128]', async () => {
    // 段 0(W 64)の画素 (31, 15) の中心は緯度・経度とも 2.8125°。段 1〜3 の画素の中心は ±0.05° の中に無い。
    const r = await runFill(plannedRectMask('M1', [2.7625, 2.8625], [2.7625, 2.8625]));
    expect(r.targets.beforeOf(0).has('0:31:15')).toBe(true);
    expect(r.targets.beforeOf(3).size).toBe(0);
    if (!r.outcome.changed) throw new Error('段 0 を変えたはず');
    expect(r.outcome.fills).toEqual([{ ids: ['M1'], rgb: [128, 128, 128] }]);
    expect(expectPainted(r, [128, 128, 128])).toBeGreaterThan(0);
  });
});

describe('UT-1103 panoRanking はボリューム(プロジェクトの並び)→ 2D マスクの一覧に重なりの規則の順位を振り、2D マスクはそれぞれの処理で比べる', () => {
  const v = (method: 'gaussian' | 'mosaic' | 'fill', strengthDeg: number) => ({ panorama: { method, strengthDeg, fillColor: '#808080' } });

  it('UT-1103 1. 順位の列と byRank の並びが表と完全一致する', () => {
    const a = panoRanking([v('fill', 1), v('gaussian', 2), v('mosaic', 1), v('gaussian', 1)], [v('gaussian', 2), v('gaussian', 2)]);
    // 弱い順: V4 g1 < V2 g2 < M1 g2 < M2 g2 < V3 m1 < V1 f(同じ g2 は一覧の後ろが上)。
    expect([a.volumeRanks, a.maskRanks]).toEqual([
      [6, 2, 5, 1],
      [3, 4],
    ]);
    expect(a.byRank.map((r) => `${r.kind}:${r.index}`)).toEqual(['volume:3', 'volume:1', 'mask2d:0', 'mask2d:1', 'volume:2', 'volume:0']);
    const b = panoRanking([v('fill', 1), v('fill', 5)], [v('fill', 1)]);
    expect([b.volumeRanks, b.maskRanks]).toEqual([[1, 2], [3]]);
    expect(b.byRank[2]?.process).toEqual({ method: 'fill', strengthDeg: 1.0, fillColor: '#808080' });
    expect(panoRanking([], [])).toEqual({ volumeRanks: [], maskRanks: [], byRank: [] });
  });
});

// ---- 2D マスクごとの処理(詳細設計 §4.15・§4.18。単体試験仕様 test-unit/mask2d-process.yml の UT-1654・UT-1655) ----

describe('UT-1654 panoRanking は 2D マスクをそれぞれの処理で比べ、panoFillsOf は 2D マスクを色の設定の組ごとにまとめる', () => {
  const p = (method: 'gaussian' | 'mosaic' | 'fill', strengthDeg: number, fillColor = '#808080') => ({ panorama: { method, strengthDeg, fillColor } });

  it('UT-1654 1. 順位の表(弱い順 M3 g1 < V g2 < M1 g3 < M2 fill)', () => {
    const r = panoRanking([p('gaussian', 2)], [p('gaussian', 3), p('fill', 1), p('gaussian', 1)]);
    expect([r.volumeRanks, r.maskRanks]).toEqual([[2], [3, 4, 1]]);
    expect(r.byRank.map((x) => `${x.kind}:${x.index}`)).toEqual(['mask2d:2', 'volume:0', 'mask2d:0', 'mask2d:1']);
  });

  it('UT-1654 2. 塗った色の組: 同じ色の設定は id を並べ、違えば分け、当てていないマスクと fill でないマスクは載らない', () => {
    const masks = [
      { id: 'A', ...p('fill', 1, '#ff0000') },
      { id: 'B', ...p('fill', 1, 'average') },
      { id: 'C', ...p('fill', 1, '#ff0000') },
      { id: 'D', ...p('fill', 1, 'average') },
      { id: 'E', ...p('gaussian', 1) },
      { id: 'F', ...p('fill', 1, '#00ff00') },
    ];
    const r = panoRanking([], masks);
    const fills = r.byRank.map((x) => {
      if (x.process.method !== 'fill') return null;
      return x.process.fillColor === 'average' ? ([1, 2, 3] as const) : x.process.fillColor === '#ff0000' ? ([255, 0, 0] as const) : ([0, 255, 0] as const);
    });
    const applied = new Set(r.maskRanks.filter((_, i) => i !== 5));
    expect(panoFillsOf(r, fills, applied, [], masks)).toEqual([
      { ids: ['A', 'C'], rgb: [255, 0, 0] },
      { ids: ['B', 'D'], rgb: [1, 2, 3] },
    ]);
  });
});

describe('UT-1655 nvrMask は 2D マスクごとの処理で当て、同じ値を全部に持たせた結果は 1 つの処理で当てた結果と同じ', () => {
  const left = (panorama: { method: 'gaussian' | 'mosaic' | 'fill'; strengthDeg: number; fillColor: string }) => plannedRectMask('L', [5, 15], [0, 10], panorama);
  const right = (panorama: { method: 'gaussian' | 'mosaic' | 'fill'; strengthDeg: number; fillColor: string }) => plannedRectMask('R', [5, 15], [40, 50], panorama);
  const red = { method: 'fill', strengthDeg: 1, fillColor: '#ff0000' } as const;
  const blue = { method: 'fill', strengthDeg: 1, fillColor: '#0000ff' } as const;
  const soft = { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } as const;

  it('UT-1655 1. L 赤・R 青は fills が 2 組で、変えたタイルの対象の画素が L は赤・R は青', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect', content: 'grid' });
    const targets = new LevelTargets();
    const pixels = new Map<number, Buffer>();
    const outcome = await maskPanoramaWith(nvr.bytes, job({ format: nvr.format, masks2d: [left(red), right(blue)], keepMaskProcess: true }), { onTile: targets.onTile, onPixels: (k, x) => pixels.set(k, Buffer.from(x)) });
    if (!outcome.changed) throw new Error('変えたはず');
    expect(outcome.fills).toEqual([
      { ids: ['L'], rgb: [255, 0, 0] },
      { ids: ['R'], rgb: [0, 0, 255] },
    ]);
    const seen = new Set<string>();
    for (const k of targets.changed) {
      const tile = targets.tiles.get(k);
      const data = pixels.get(k);
      if (tile === undefined || data === undefined) throw new Error(`k ${k}`);
      tile.after.forEach((t, i) => {
        if (t !== 0) seen.add(data.subarray(i * 3, i * 3 + 3).join(','));
      });
    }
    expect([...seen].sort()).toEqual(['0,0,255', '255,0,0']);
  }, timeout(30_000));

  it('UT-1655 2. 値が同じ 2 つのマスクを個別に持たせた結果と、method の指定で揃えた結果はバイト一致する', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect', content: 'grid' });
    const a = await maskPanoramaWith(nvr.bytes, job({ format: nvr.format, masks2d: [left(soft), right(soft)], keepMaskProcess: true }));
    const b = await maskPanoramaWith(nvr.bytes, job({ format: nvr.format, masks2d: [left(red), right(blue)], method: 'gaussian', strengthDeg: 1 }));
    if (!a.changed || !b.changed) throw new Error('変えたはず');
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(a.fills).toEqual([]);
  }, timeout(30_000));
});

// ---- 垂直のボリューム(詳細設計 §4.55。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1172) ----

describe('UT-1172 パノラマのマスクで垂直のボリュームの対象の画素は、同じ範囲の水平のボリュームと一致する(向き 0° と 90°)', () => {
  const verticalBox = (origin: readonly [number, number], headingDeg: number): PlannedVolume =>
    normalizeVolume({
      id: 'V',
      name: 'V',
      orientation: 'vertical',
      plane: { origin, headingDeg },
      shape: { type: 'rect', center: [0, 0], width: 2, depth: 2, rotationDeg: 0 },
      zBottom: -1,
      zTop: 1,
      pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
      panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
    });
  /** 変えたタイルの番号の集合と、タイルごとの対象の画素の集合。 */
  const pixelsOf = (targets: LevelTargets): { changed: number[]; tiles: Record<number, string[]> } => {
    const tiles: Record<number, string[]> = {};
    for (const [index, tile] of targets.tiles) {
      const set: string[] = [];
      tile.after.forEach((v, i) => {
        if (v !== 0) set.push(String(i));
      });
      if (set.length > 0) tiles[index] = set;
    }
    return { changed: [...targets.changed].sort((x, y) => x - y), tiles };
  };

  it('UT-1172 1・2. 0°・90° は水平の柱と同じ画素、壁の向こうは変えない', async () => {
    const nvr = await equirectNvr([{ type: 'plane', axis: 'x', value: 100 }]);
    const a = await run(nvr, { volumes: [plannedBoxVolume('V', [2, 4], [-1, 1], [-1, 1]) as PlannedVolume] });
    const b = await run(nvr, { volumes: [verticalBox([3, 0], 0)] });
    const c = await run(nvr, { volumes: [verticalBox([3, 0], 90)] });
    const d = await run(nvr, { volumes: [verticalBox([150, 0], 0)] });
    const expected = pixelsOf(a.targets);
    expect(expected.changed.length).toBeGreaterThan(0);
    expect(pixelsOf(b.targets)).toEqual(expected);
    expect(pixelsOf(c.targets)).toEqual(expected);
    expect(d.targets.changed).toEqual([]);
    expect(d.outcome.hits.volumes).toEqual([]);
  });
});
