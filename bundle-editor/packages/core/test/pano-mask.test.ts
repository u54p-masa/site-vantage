// パノラマのマスク(詳細設計 §4.15・§5.9・§4.19。単体試験仕様 test-unit/mask-pano.yml の UT-251〜UT-258・UT-265・UT-W77)。
// 期待の画素の集合は、試験の中で光線と箱・2D マスクの式を素朴に解いて作る(本体の geometry.ts・projection.ts を使わない)。
import { beforeAll, describe, expect, it } from 'vitest';
import { dilateVisible, isHidden, maskPanoramaWith } from '../src/mask/pano-mask.ts';
import type { PanoMaskJob } from '../src/mask/types.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { InlinePool } from '../src/workers/pool.ts';
import {
  equirectBoxHits,
  LevelTargets,
  makeMaskNvr,
  maskPanoJob,
  naiveCubeDirection,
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

describe('UT-265 nvrMask は変えるタイルが無ければ変えないの印と当たりを返し、あれば変えたタイルだけを差し替えて梱包する', () => {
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
