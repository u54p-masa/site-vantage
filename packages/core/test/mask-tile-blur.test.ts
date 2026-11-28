// タイルのぼかし(詳細設計 §4.16・UT-W75 の d・e は書き出しの流れ §5.8。単体試験仕様 test-unit/mask-pano.yml の UT-259〜UT-264・UT-W75・UT-W76・UT-W78、
// test-unit/mask-fill-voxel.yml の UT-895、test-unit/per-volume-settings.yml の UT-1104)。
// 期待値は、元のバイト列から sharp で復号した画素で試験の中で組む(キャンバスの引き方は UT-214 の素朴な式)。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { maskPanoramaWith, type PanoMaskHooks } from '../src/mask/pano-mask.ts';
import { exportBundle } from '../src/pipeline/pipeline.ts';
import { LevelSizes, type DepthGeometry } from '../src/mask/projection.ts';
import { buildCanvas, gaussianParams, loadSharp, mosaicCell, TILE_CACHE_BYTES, TileDecoder, type Sharp } from '../src/mask/tile-blur.ts';
import type { PanoMaskJob, PanoMaskOutcome } from '../src/mask/types.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { timeout } from './timeout.ts';
import {
  LevelTargets,
  makeMaskBundle,
  makeMaskNvr,
  makeMaskProject,
  maskProjectText,
  prismVolume,
  rectMask2d,
  makeTempDir,
  maskPanoJob,
  naiveWrapEquirect,
  plannedBoxVolume,
  plannedRectMask,
  type MakeMaskNvrOptions,
  type MaskNvr,
  type MaskPanoJobOptions,
  type TempDir,
} from './synth/index.ts';

const ENTRY = 'd0/pano/00000.nvr';
let sharp: Sharp;
beforeAll(async () => {
  sharp = await loadSharp();
});

const job = (options: MaskPanoJobOptions): PanoMaskJob => maskPanoJob(options) as PanoMaskJob;

interface Captured {
  readonly targets: LevelTargets;
  readonly pixels: Map<number, Buffer>;
  readonly decodes: number[];
  readonly outcome: PanoMaskOutcome;
}

async function run(nvr: MaskNvr, options: MaskPanoJobOptions, hooks: Omit<PanoMaskHooks, 'onTile' | 'onPixels' | 'onDecode'> = {}): Promise<Captured> {
  const targets = new LevelTargets();
  const pixels = new Map<number, Buffer>();
  const decodes: number[] = [];
  const outcome = await maskPanoramaWith(nvr.bytes, job({ format: nvr.format, ...options }), {
    ...hooks,
    onTile: targets.onTile,
    onPixels: (k, p) => pixels.set(k, Buffer.from(p)),
    onDecode: (k) => decodes.push(k),
  });
  return { targets, pixels, decodes, outcome };
}

/** 元のバイト列を sharp で復号した RGB の画素。 */
async function decodeRgb(bytes: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(bytes).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const errorOf = async (promise: Promise<unknown>): Promise<{ code: string; params: unknown } | null> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BundleEditorError) return { code: error.code, params: error.params };
    throw error;
  }
  return null;
};

/** UT-255 a の 2D 矩形(最上段の k = 107・108、段 0 の k = 11・12 などに当たる)。 */
const M255a = plannedRectMask('M1', [5, 15], [0, 10]);
/** UT-256 の 2D 矩形(キューブの前の面の中央)。 */
const M256 = plannedRectMask('M1', [-5, 5], [-5, 5]);
/** UT-262 c の 2D 矩形(Mb は k = 108 の中だけ、Ma は k = 107 の中だけ)。 */
const Ma = plannedRectMask('Ma', [20, 30], [10, 30]);
const Mb = plannedRectMask('Mb', [20, 30], [-30, -10]);

describe('UT-W78 強さの換算の境界: σ の下限 0.3、マスの一辺の丸めと最小 1、強さの上限 5', () => {
  it('UT-W78 a〜c (σ_px, r)', () => {
    const near = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-4);
    const a = gaussianParams('equirect', 64, 0.5);
    expect(a).toEqual({ sigma: 0.3, radius: 1 });
    const b = gaussianParams('cubemap', 128, 0.5);
    near(b.sigma, 0.5585);
    expect(b.radius).toBe(2);
    const c = gaussianParams('equirect', 512, 5);
    near(c.sigma, 7.1111);
    expect(c.radius).toBe(22);
  });

  it('UT-W78 d〜f マスの一辺', () => {
    expect([mosaicCell('equirect', 64, 1), mosaicCell('equirect', 512, 1)]).toEqual([1, 1]);
    expect([mosaicCell('cubemap', 128, 5), mosaicCell('equirect', 512, 5)]).toEqual([6, 7]);
    expect(mosaicCell('cubemap', 128, 1.4)).toBe(2);
  });
});

describe('UT-259 gaussian は σ_px・縁 r のキャンバスを sharp の blur に通し、対象の画素だけを置き換える', () => {
  let nvr: MaskNvr;
  beforeAll(async () => {
    nvr = await makeMaskNvr({ format: 'equirect' });
  });

  /** 試験の中で組むキャンバス(UT-214 の引き方)をぼかしてタイルの範囲を切り出す。 */
  async function expectedBlur(k: number, sigma: number, radius: number): Promise<Buffer> {
    const level = Math.floor(k / 32);
    const tw = 8 * 2 ** level;
    const width = 8 * tw;
    const height = width / 2;
    const left = (k % 8) * tw;
    const top = Math.floor((k % 32) / 8) * tw;
    const size = tw + 2 * radius;
    const canvas = Buffer.alloc(size * size * 3);
    const decoded = new Map<number, Buffer>();
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const [x, y] = naiveWrapEquirect(width, height, left - radius + i, top - radius + j);
        const source = level * 32 + Math.floor(y / tw) * 8 + Math.floor(x / tw);
        if (!decoded.has(source)) decoded.set(source, (await decodeRgb(nvr.entries[source] as Buffer)).data);
        const from = ((y % tw) * tw + (x % tw)) * 3;
        (decoded.get(source) as Buffer).copy(canvas, (j * size + i) * 3, from, from + 3);
      }
    }
    const blurred = await sharp(canvas, { raw: { width: size, height: size, channels: 3 } }).blur(sigma).raw().toBuffer();
    const out = Buffer.alloc(tw * tw * 3);
    for (let y = 0; y < tw; y++) blurred.copy(out, y * tw * 3, ((y + radius) * size + radius) * 3, ((y + radius) * size + radius + tw) * 3);
    return out;
  }

  it('UT-259 a・b 最上段の k = 108 と段 0 の k = 12', async () => {
    const mask = plannedRectMask('M1', [20, 40], [-60, -30]);
    const table: [number, number, [number, number, number, number]][] = [
      // 強さ, 最上段 (σ, r), 段 0 (σ, r)
      [1.0, 0, [1.4222, 5, 0.3, 1]],
      [5, 0, [7.1111, 22, 0.8889, 3]],
    ];
    for (const [strength, , [topSigma, topR, baseSigma, baseR]] of table) {
      const captured = await run(nvr, { masks2d: [mask], method: 'gaussian', strengthDeg: strength });
      for (const [k, sigmaRounded, radius, width] of [
        [108, topSigma, topR, 512],
        [12, baseSigma, baseR, 64],
      ] as const) {
        const sigma = Math.max(0.3, (strength * width) / 360);
        expect(Math.abs(sigma - sigmaRounded)).toBeLessThanOrEqual(1e-4);
        const expected = await expectedBlur(k, sigma, radius);
        const original = (await decodeRgb(nvr.entries[k] as Buffer)).data;
        const tile = captured.targets.tiles.get(k);
        const actual = captured.pixels.get(k);
        if (tile === undefined || actual === undefined) throw new Error(`k ${k} を変えたはず`);
        let targetCount = 0;
        tile.after.forEach((t, p) => {
          const want = t !== 0 ? expected : original;
          if (t !== 0) targetCount++;
          expect([...actual.subarray(p * 3, p * 3 + 3)], `k ${k} 画素 ${p}`).toEqual([...want.subarray(p * 3, p * 3 + 3)]);
        });
        expect(targetCount).toBeGreaterThan(0);
        expect(targetCount).toBeLessThan(tile.after.length);
      }
    }
  });
});

describe('UT-260 mosaic はマスの一辺 c で、段・面の左上を原点にし、端で切れたマスを輪・面をまたがせない', () => {
  let equirect: MaskNvr;
  let cube: MaskNvr;
  beforeAll(async () => {
    [equirect, cube] = await Promise.all([makeMaskNvr({ format: 'equirect' }), makeMaskNvr({ format: 'cubemap' })]);
  });

  /** 段の画素 (x, y) の元の値(タイルを復号して引く)。 */
  async function levelPixels(nvr: MaskNvr, level: number, face: number) {
    const cubemap = nvr.format === 'cubemap';
    const tw = cubemap ? 8 * 2 ** level : 8 * 2 ** level;
    const th = cubemap ? tw / 2 : tw;
    const cache = new Map<number, Buffer>();
    return async (x: number, y: number): Promise<[number, number, number]> => {
      const row = Math.floor(y / th);
      const col = Math.floor(x / tw);
      const k = cubemap ? level * 48 + face * 8 + row * 2 + col : level * 32 + row * 8 + col;
      if (!cache.has(k)) cache.set(k, (await decodeRgb(nvr.entries[k] as Buffer)).data);
      const o = ((y - row * th) * tw + (x - col * tw)) * 3;
      const d = cache.get(k) as Buffer;
      return [d[o] as number, d[o + 1] as number, d[o + 2] as number];
    };
  }

  async function cellAverage(get: (x: number, y: number) => Promise<[number, number, number]>, x0: number, x1: number, y0: number, y1: number) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = await get(x, y);
        p.forEach((v, c) => (sum[c] = (sum[c] as number) + v));
        n++;
      }
    }
    // 四捨五入(0.5 は切り上げ)。
    return sum.map((s) => Math.floor(s / n + 0.5));
  }

  const pixelOf = (pixels: Buffer, tw: number, x: number, y: number): number[] => [...pixels.subarray((y * tw + x) * 3, (y * tw + x) * 3 + 3)];

  it('UT-260 a. 正距円筒の最上段の k = 105 全体: c = 7 で x・y 64〜69 は段の (63〜69)² の平均', async () => {
    const captured = await run(equirect, { masks2d: [plannedRectMask('M1', [0, 45], [90, 135])], method: 'mosaic', strengthDeg: 5 });
    expect(captured.targets.tiles.get(105)?.before.every((v) => v === 1)).toBe(true);
    const pixels = captured.pixels.get(105) as Buffer;
    const get = await levelPixels(equirect, 3, 0);
    const expected = await cellAverage(get, 63, 69, 63, 69);
    for (let y = 64; y <= 69; y++) for (let x = 64; x <= 69; x++) expect(pixelOf(pixels, 64, x - 64, y - 64)).toEqual(expected);
    // 次のマス(70〜76)は別の平均。
    expect(pixelOf(pixels, 64, 70 - 64, 70 - 64)).toEqual(await cellAverage(get, 70, 76, 70, 76));
  });

  it('UT-260 b. 正距円筒の右端 x = 511 は幅 1 のマスの平均で x = 0 を含まない', async () => {
    const captured = await run(equirect, { masks2d: [plannedRectMask('M1', [0, 10], [-180, -175])], method: 'mosaic', strengthDeg: 5 });
    const tile = captured.targets.tiles.get(111);
    const pixels = captured.pixels.get(111);
    if (tile === undefined || pixels === undefined) throw new Error('k = 111 を変えたはず');
    const get = await levelPixels(equirect, 3, 0);
    let checked = 0;
    for (let y = 0; y < 64; y++) {
      if (tile.after[y * 64 + 63] === 0) continue;
      const ly = 64 + y;
      const cy = Math.floor(ly / 7);
      expect(pixelOf(pixels, 64, 63, y), `y ${ly}`).toEqual(await cellAverage(get, 511, 511, cy * 7, cy * 7 + 6));
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('UT-260 c. キューブの前の面の右端: c = 6 で a = 126・127 は幅 2 のマスの平均(隣の面を含まない)', async () => {
    const captured = await run(cube, { masks2d: [plannedRectMask('M1', [-5, 5], [-45, -40])], method: 'mosaic', strengthDeg: 5 });
    const get = await levelPixels(cube, 3, 0);
    let checked = 0;
    for (const k of [147, 149]) {
      const tile = captured.targets.tiles.get(k);
      const pixels = captured.pixels.get(k);
      if (tile === undefined || pixels === undefined) throw new Error(`k ${k} を変えたはず`);
      for (let y = 0; y < 32; y++) {
        for (const x of [62, 63]) {
          if (tile.after[y * 64 + x] === 0) continue;
          const b = tile.top + y;
          const cy = Math.floor(b / 6);
          expect(pixelOf(pixels, 64, x, y), `b ${b}`).toEqual(await cellAverage(get, 126, 127, cy * 6, Math.min(127, cy * 6 + 5)));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('UT-260 d. 強さ 1.0° の段 0(c = 1)の対象の画素は元のまま', async () => {
    const captured = await run(equirect, { masks2d: [M255a], method: 'mosaic', strengthDeg: 1 });
    for (const k of [11, 12]) {
      const original = (await decodeRgb(equirect.entries[k] as Buffer)).data;
      expect((captured.pixels.get(k) as Buffer).equals(original)).toBe(true);
    }
  });
});

describe('UT-261 fill は縁を作らず、対象の画素だけを塗りつぶしの色(fillColor を省いた既定で (128, 128, 128))にする', () => {
  it('UT-261 k = 107・108 と、隣の k = 106 を復号できないものにした変種', async () => {
    const intact = await makeMaskNvr({ format: 'equirect' });
    const broken = await makeMaskNvr({ format: 'equirect', entry: (k) => (k === 106 ? Buffer.alloc(64) : undefined) });
    const results: Captured[] = [];
    for (const nvr of [intact, broken]) {
      const captured = await run(nvr, { masks2d: [M255a], method: 'fill' });
      results.push(captured);
      expect(captured.decodes).not.toContain(106);
      for (const k of [107, 108]) {
        const tile = captured.targets.tiles.get(k);
        const pixels = captured.pixels.get(k);
        if (tile === undefined || pixels === undefined) throw new Error(`k ${k} を変えたはず`);
        const original = (await decodeRgb(intact.entries[k] as Buffer)).data;
        tile.after.forEach((t, p) => {
          expect([...pixels.subarray(p * 3, p * 3 + 3)]).toEqual(t !== 0 ? [128, 128, 128] : [...original.subarray(p * 3, p * 3 + 3)]);
        });
      }
    }
    for (const k of [107, 108]) expect((results[1]?.pixels.get(k) as Buffer).equals(results[0]?.pixels.get(k) as Buffer)).toBe(true);
  });
});

describe('UT-895 パノラマの fill は対象の画素を fillColor の #rrggbb にし、nvrMask の結果とレポートの panoramas[].fills に塗ったマスクと色を載せ、ほかの方式は空', () => {
  it('UT-895 a. UT-261 の入力で fillColor "#1F2A44" は対象の画素が (31, 42, 68)、対象でない画素は元のまま、結果の塗った色が [31, 42, 68]', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect' });
    const captured = await run(nvr, { masks2d: [M255a], method: 'fill', fillColor: '#1F2A44' });
    for (const k of [107, 108]) {
      const tile = captured.targets.tiles.get(k);
      const pixels = captured.pixels.get(k);
      if (tile === undefined || pixels === undefined) throw new Error(`k ${k} を変えたはず`);
      const original = (await decodeRgb(nvr.entries[k] as Buffer)).data;
      tile.after.forEach((t, p) => {
        expect([...pixels.subarray(p * 3, p * 3 + 3)]).toEqual(t !== 0 ? [31, 42, 68] : [...original.subarray(p * 3, p * 3 + 3)]);
      });
    }
    expect(captured.outcome.changed).toBe(true);
    expect(captured.outcome.changed && captured.outcome.fills).toEqual([{ ids: [M255a.id], rgb: [31, 42, 68] }]);
  });

  it('UT-895 b. 合成 bundle K と M1 だけの書き出しで、レポートの panoramas[].fills は fill が [{ ids [M1], rgb [31, 42, 68] }]、gaussian が []', async () => {
    const dir = await makeTempDir('be-ut895-');
    try {
      const made = await makeMaskBundle();
      const input = await dir.write('in.bundle', made.bytes);
      const source = { fileName: 'in.bundle', size: made.bytes.length, serial: '777' };
      const masks2d = [rectMask2d('M1', { dataset: 'd1', index: 1 }, [-10, 10], [-10, 10])];
      const colors = async (name: string, panorama: Record<string, unknown>): Promise<unknown[]> => {
        const project = await dir.write(`${name}.mask.json`, maskProjectText(makeMaskProject({ source, masks2d, export: { panorama } })));
        const { report } = await exportBundle({ input, project, output: `${dir.path}/${name}.bundle`, workDir: dir.path, pool: 'inline' });
        expect(report.panoramas.length).toBeGreaterThan(0);
        return report.panoramas.map((p) => p.fills);
      };
      const fill = await colors('fill', { method: 'fill', fillColor: '#1F2A44' });
      expect(fill.every((c) => JSON.stringify(c) === JSON.stringify([{ ids: ['M1'], rgb: [31, 42, 68] }]))).toBe(true);
      const gaussian = await colors('gaussian', { method: 'gaussian' });
      expect(gaussian.every((c) => JSON.stringify(c) === '[]')).toBe(true);
    } finally {
      await dir.dispose();
    }
  }, timeout(30_000));
});

describe('UT-262 キャンバスの縁は元のバイト列から復号した隣のタイルの画素で、極・輪・面の継ぎ目の向こうから引く', () => {
  const depthOf = (format: 'equirect' | 'cubemap'): DepthGeometry =>
    format === 'equirect'
      ? { format, width: 64, height: 32, tileWidth: 8, tileHeight: 8 }
      : { format, width: 32, height: 32, tileWidth: 16, tileHeight: 8 };
  const decoderOf = (nvr: MaskNvr): TileDecoder => new TileDecoder(sharp, nvr.entries, ENTRY, new LevelSizes(nvr.format, ENTRY, depthOf(nvr.format)));
  const pixelAt = (image: { data: Buffer; width: number }, x: number, y: number): number[] => [
    ...image.data.subarray((y * image.width + x) * 3, (y * image.width + x) * 3 + 3),
  ];

  it('UT-262 a. 正距円筒の最上段の k = 96: 左の縁は k = 103(輪)、上の縁は k = 100(極の向こう)', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect' });
    const decoder = decoderOf(nvr);
    const geometry = (await decoder.decode(96)).geometry;
    const r = gaussianParams('equirect', 512, 5).radius;
    expect(r).toBe(22);
    const canvas = await buildCanvas(decoder, geometry, 0, -r, -r, 64 + 2 * r, 64 + 2 * r);
    const k103 = await decodeRgb(nvr.entries[103] as Buffer);
    const k100 = await decodeRgb(nvr.entries[100] as Buffer);
    for (let y = 0; y < 64; y++) {
      for (let i = 0; i < r; i++) expect(pixelAt(canvas, i, r + y)).toEqual(pixelAt(k103, 64 - r + i, y));
    }
    for (let x = 0; x < 64; x++) {
      for (let j = 0; j < r; j++) expect(pixelAt(canvas, r + x, j)).toEqual(pixelAt(k100, x, r - 1 - j));
    }
  });

  it('UT-262 b. キューブの前の面の列 1・行 1 の右の縁は右の面の列 0・行 1 のタイル', async () => {
    const nvr = await makeMaskNvr({ format: 'cubemap' });
    const decoder = decoderOf(nvr);
    const k = 3 * 48 + 0 * 8 + 1 * 2 + 1;
    const right = 3 * 48 + 3 * 8 + 1 * 2 + 0;
    const geometry = (await decoder.decode(k)).geometry;
    const r = 22;
    const canvas = await buildCanvas(decoder, geometry, 0, 64 - r, 32 - r, 64 + 2 * r, 32 + 2 * r);
    const rightPixels = await decodeRgb(nvr.entries[right] as Buffer);
    const color = pixelAt(rightPixels, 0, 0);
    // 単色のタイルなので、右の縁(タイルの行の範囲)はどれも右の面の列 0・行 1 のタイルの色。
    expect(pixelAt(await decodeRgb(nvr.entries[k] as Buffer), 0, 0)).not.toEqual(color);
    for (let y = 0; y < 32; y++) for (let i = 0; i < r; i++) expect(pixelAt(canvas, r + 64 + i, r + y)).toEqual(color);
  });

  it('UT-262 c. k = 108 の結果は Ma(k = 107)を足しても変わらない(縁にぼかした後の k = 107 を使わない)', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect' });
    const onlyB = await run(nvr, { masks2d: [Mb], method: 'gaussian', strengthDeg: 5 });
    const both = await run(nvr, { masks2d: [Ma, Mb], method: 'gaussian', strengthDeg: 5 });
    expect(onlyB.targets.changed.filter((k) => k >= 96)).toEqual([108]);
    expect(both.targets.changed.filter((k) => k >= 96)).toEqual([107, 108]);
    expect((both.pixels.get(108) as Buffer).equals(onlyB.pixels.get(108) as Buffer)).toBe(true);
  });
});

describe('UT-263 変えたタイルは jpeg を品質 92・元のプログレッシブ・4:4:4 は 4:4:4 そのほかは 4:2:0、webp を品質 90 の非可逆で符号化し直す', () => {
  const variants: [string, Partial<MakeMaskNvrOptions>, (s: ReturnType<Sharp>) => ReturnType<Sharp>][] = [
    ['a. jpeg ベースライン 4:2:0', {}, (s) => s.jpeg({ quality: 92, progressive: false, chromaSubsampling: '4:2:0' })],
    [
      'b. jpeg プログレッシブ 4:4:4',
      { progressive: true, chromaSubsampling: '4:4:4' },
      (s) => s.jpeg({ quality: 92, progressive: true, chromaSubsampling: '4:4:4' }),
    ],
    ['c. webp', { imageFormat: 'webp' }, (s) => s.webp({ quality: 90, lossless: false })],
  ];

  for (const [title, options, encode] of variants) {
    it(`UT-263 ${title}`, async () => {
      for (const [format, mask] of [
        ['equirect', M255a],
        ['cubemap', M256],
      ] as const) {
        const nvr = await makeMaskNvr({ format, ...options });
        const captured = await run(nvr, { masks2d: [mask], method: 'fill' });
        if (!captured.outcome.changed) throw new Error('変えたはず');
        const packed = NvrArchive.parse(Buffer.from(captured.outcome.bytes), format);
        expect(captured.outcome.tiles.length).toBeGreaterThan(0);
        for (const { index } of captured.outcome.tiles) {
          const data = packed.entries[index]?.data as Buffer;
          const [w, h] = nvr.tileSize(index);
          const pixels = captured.pixels.get(index) as Buffer;
          const expected = await encode(sharp(pixels, { raw: { width: w, height: h, channels: 3 } })).toBuffer();
          expect(data.equals(expected), `${format} k ${index}`).toBe(true);
          const meta = await sharp(data).metadata();
          const originalMeta = await sharp(nvr.entries[index] as Buffer).metadata();
          expect([meta.width, meta.height, meta.format]).toEqual([originalMeta.width, originalMeta.height, originalMeta.format]);
          expect(meta.icc).toBeUndefined();
          expect(meta.exif).toBeUndefined();
          if (options.imageFormat === 'webp') expect(data.subarray(12, 16).toString('latin1')).toBe('VP8 ');
        }
      }
    });
  }
});

describe('UT-264 変えるタイルや縁に使うタイルが jpeg・webp でない・復号できないと TILE_FORMAT', () => {
  const gaussian = (nvr: MaskNvr): Promise<unknown> => maskPanoramaWith(nvr.bytes, job({ masks2d: [M255a] }));
  /** 最上段の対象を k = 107 の左端(x = 192)から r(5 px)以内の x = 193〜 に寄せた矩形(k = 106 は縁にだけ使う)。 */
  const nearEdge = (nvr: MaskNvr): Promise<unknown> => maskPanoramaWith(nvr.bytes, job({ masks2d: [plannedRectMask('M1', [5, 15], [40, 43.5])] }));

  it('UT-264 a・b は index 107、c は縁にだけ使う index 106、d は誤りにならない', async () => {
    const png = await sharp(Buffer.alloc(64 * 64 * 3, 90), { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
    const a = await makeMaskNvr({ format: 'equirect', entry: (k) => (k === 107 ? png : undefined) });
    const b = await makeMaskNvr({ format: 'equirect', entry: (k) => (k === 107 ? Buffer.alloc(64) : undefined) });
    const c = await makeMaskNvr({ format: 'equirect', entry: (k) => (k === 106 ? Buffer.alloc(64) : undefined) });
    const d = await makeMaskNvr({ format: 'equirect' });
    expect(await errorOf(gaussian(a))).toEqual({ code: 'TILE_FORMAT', params: { entry: ENTRY, index: 107 } });
    expect(await errorOf(gaussian(b))).toEqual({ code: 'TILE_FORMAT', params: { entry: ENTRY, index: 107 } });
    expect(await errorOf(nearEdge(c))).toEqual({ code: 'TILE_FORMAT', params: { entry: ENTRY, index: 106 } });
    // 対象が k = 106 から r より離れていれば、キャンバスは k = 106 に届かず、復号しない(§4.16)。
    expect(await errorOf(gaussian(c))).toBeNull();
    expect(await errorOf(gaussian(d))).toBeNull();
    expect(await errorOf(nearEdge(d))).toBeNull();
  });

  it('UT-264 補 範囲外の番号は見出しを読めず(null)、復号は RangeError', async () => {
    const nvr = await makeMaskNvr({ format: 'equirect' });
    const decoder = new TileDecoder(sharp, nvr.entries, ENTRY, new LevelSizes('equirect', ENTRY, { format: 'equirect', width: 64, height: 32, tileWidth: 8, tileHeight: 8 }));
    expect(await decoder.headerSize(1000)).toBeNull();
    expect(await decoder.headerSize(0)).toEqual({ width: 8, height: 8 });
    await expect(decoder.decode(1000)).rejects.toThrow(RangeError);
  });
});

describe('UT-W76 復号したタイルの保持の上限を超えると古いものから捨て、結果は変わらない', () => {
  it('UT-W76 a. 既定 24 MiB と b. タイル 1 枚分', async () => {
    expect(TILE_CACHE_BYTES).toBe(24 * 1_048_576);
    const nvr = await makeMaskNvr({ format: 'equirect' });
    const options: MaskPanoJobOptions = { masks2d: [Ma, Mb], method: 'gaussian', strengthDeg: 5 };
    const a = await run(nvr, options);
    const b = await run(nvr, options, { tileCacheBytes: 64 * 64 * 3 });
    if (!a.outcome.changed || !b.outcome.changed) throw new Error('変えたはず');
    expect(Buffer.from(b.outcome.bytes).equals(Buffer.from(a.outcome.bytes))).toBe(true);
    expect(b.decodes.length).toBeGreaterThan(a.decodes.length);
    // 既定では同じタイルを 2 度復号しない。
    expect(new Set(a.decodes).size).toBe(a.decodes.length);
  });
});

describe('UT-W75 sharp は export でパノラマを開くときだけ読み込み、concurrency(1)・cache(false) にする', () => {
  let dir: TempDir;
  let bundlePath: string;
  beforeAll(async () => {
    dir = await makeTempDir('be-tile-blur-');
    bundlePath = await dir.write('k.bundle', (await makeMaskBundle()).bytes);
  });
  afterAll(async () => {
    await dir.dispose();
  });

  it('UT-W75 a〜c inspectBundle・roundtrip・initProject は sharp を読み込まず、loadSharp は読み込んで concurrency(1)・cache(false) を呼ぶ', async () => {
    // 読み込みの回数と concurrency・cache の呼び出しを数える(中身は本物のまま)。モジュールを読み直した後の import にだけ効く。
    let loads = 0;
    vi.resetModules();
    vi.doMock('sharp', async (importOriginal) => {
      loads++;
      const actual = await importOriginal<typeof import('sharp')>();
      vi.spyOn(actual.default, 'concurrency');
      vi.spyOn(actual.default, 'cache');
      return actual;
    });
    const core = await import('../src/index.ts');
    await core.inspectBundle(bundlePath);
    await core.roundtrip({ input: bundlePath, workDir: dir.path, pool: 'inline' });
    await core.initProject(bundlePath, `${dir.path}/k.bundle-project.json`);
    expect(loads).toBe(0);

    const fresh = await import('../src/mask/tile-blur.ts');
    const loaded = await fresh.loadSharp();
    expect(loads).toBe(1);
    expect(await fresh.loadSharp()).toBe(loaded);
    expect(loads).toBe(1);
    expect(loaded.concurrency).toHaveBeenCalledWith(1);
    expect(loaded.cache).toHaveBeenCalledWith(false);
    vi.doUnmock('sharp');
  });

  it('UT-W75 d・e export(panorama none のボリュームだけ)は sharp を読み込まず、export(2D マスク 1 つ)は読み込んで concurrency(1)・cache(false) を呼ぶ', async () => {
    const made = await makeMaskBundle();
    const source = { fileName: 'k.bundle', size: made.bytes.length, serial: '777' };
    const run = async (name: string, content: Parameters<typeof makeMaskProject>[0]): Promise<{ loads: number; sharp: Sharp | null }> => {
      let loads = 0;
      let loaded: Sharp | null = null;
      vi.resetModules();
      vi.doMock('sharp', async (importOriginal) => {
        loads++;
        const actual = await importOriginal<typeof import('sharp')>();
        vi.spyOn(actual.default, 'concurrency');
        vi.spyOn(actual.default, 'cache');
        loaded = actual.default;
        return actual;
      });
      try {
        const core = await import('../src/index.ts');
        const project = await dir.write(`${name}.mask.json`, maskProjectText(makeMaskProject(content)));
        await core.exportBundle({ input: bundlePath, project, output: `${dir.path}/${name}.bundle`, workDir: dir.path, pool: 'inline' });
      } finally {
        vi.doUnmock('sharp');
      }
      return { loads, sharp: loaded };
    };
    // d. パノラマを開かない(panorama none のボリュームだけ)。
    const d = await run('d', { source, volumes: [prismVolume('V1', [9.5, 10.5], [-0.5, 0.5], [-0.5, 0.5], { panorama: 'none' })] });
    expect(d.loads).toBe(0);
    // e. 2D マスク 1 つ(パノラマを開く)。
    const e = await run('e', { source, masks2d: [rectMask2d('M1', { dataset: 'd0', index: 0 }, [-10, 10], [-10, 10])] });
    expect(e.loads).toBe(1);
    const sharp = e.sharp as unknown as Sharp;
    expect(sharp.concurrency).toHaveBeenCalledWith(1);
    expect(sharp.cache).toHaveBeenCalledWith(false);
  });
});

describe('UT-1104 方式・強さ・色の違うマスクが重なる画素は、重なりの規則で選んだ 1 つのマスクの処理だけを当てる(パノラマ)', () => {
  // V はカメラの +x(経度 0・緯度 0)の柱、M は緯度 0〜10°・経度 0〜10° の 2D 矩形で、V の右上の 4 分の 1 ほどと重なる。
  type PanoProc = { readonly method: 'gaussian' | 'mosaic' | 'fill' | 'none'; readonly strengthDeg: number; readonly fillColor: string };
  const V = (id: string, panorama: PanoProc) => plannedBoxVolume(id, [10, 11], [-0.5, 0.5], [-0.5, 0.5], { panorama });
  const M = plannedRectMask('M', [0, 10], [0, 10]);
  let nvr: MaskNvr;
  beforeAll(async () => {
    nvr = await makeMaskNvr({ format: 'equirect', content: 'grid' });
  });

  /** 2D マスクの処理を settings で、ボリュームはそれぞれの処理で回す。 */
  const runWith = (volumes: readonly ReturnType<typeof V>[], masks: readonly (typeof M)[], method: 'gaussian' | 'mosaic' | 'fill', strengthDeg: number | null, fillColor = '#808080') =>
    run(nvr, { volumes, masks2d: masks, method, strengthDeg, fillColor, keepVolumeProcess: true });

  /**
   * 合わせた結果 c の、変えたタイルの画素ごとの期待: winner(p) が返す単独の結果の、その画素の値(単独で変えていなければ元の画素)。
   * どの単独の結果の対象でもない画素は元のまま。単独の結果の対象(1 px 広げた後)は LevelTargets.tiles の after。
   */
  async function expectComposed(c: Captured, singles: readonly Captured[], winner: (inside: readonly boolean[]) => number): Promise<number> {
    let checked = 0;
    for (const [k, pixels] of c.pixels) {
      const original = (await decodeRgb(nvr.entries[k] as Buffer)).data;
      const tile = c.targets.tiles.get(k);
      if (tile === undefined) throw new Error(`k ${k} の対象が無い`);
      for (let p = 0; p < tile.after.length; p++) {
        const inside = singles.map((s) => (s.targets.tiles.get(k)?.after[p] ?? 0) !== 0);
        const w = inside.some(Boolean) ? winner(inside) : -1;
        const source = w < 0 ? original : (singles[w]?.pixels.get(k) ?? original);
        expect([...pixels.subarray(p * 3, p * 3 + 3)], `k ${k} p ${p}`).toEqual([...source.subarray(p * 3, p * 3 + 3)]);
        if (inside.filter(Boolean).length === 2) checked++;
      }
    }
    return checked;
  }

  it('UT-1104 a. V べた塗り赤と M ぼかす 1.0° は、重なりを赤、M だけの画素を M のぼかし、fills は V だけ', async () => {
    const red: PanoProc = { method: 'fill', strengthDeg: 1, fillColor: '#ff0000' };
    const a = await runWith([V('V', red)], [], 'gaussian', 1.0);
    const b = await runWith([], [M], 'gaussian', 1.0);
    const c = await runWith([V('V', red)], [M], 'gaussian', 1.0);
    expect(await expectComposed(c, [a, b], (inside) => (inside[0] ? 0 : 1))).toBeGreaterThan(0);
    expect(c.outcome.changed && c.outcome.fills).toEqual([{ ids: ['V'], rgb: [255, 0, 0] }]);
  }, timeout(30_000));

  it('UT-1104 b. 同じぼかすなら強さの大きい方: V 2.0° と M 1.0° は重なりを V、V 1.0° と M 2.0° は重なりを M', async () => {
    const strong: PanoProc = { method: 'gaussian', strengthDeg: 2, fillColor: '#808080' };
    const weak: PanoProc = { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' };
    const a = await runWith([V('V', strong)], [], 'gaussian', 1.0);
    const b = await runWith([], [M], 'gaussian', 1.0);
    const c = await runWith([V('V', strong)], [M], 'gaussian', 1.0);
    expect(await expectComposed(c, [a, b], (inside) => (inside[0] ? 0 : 1))).toBeGreaterThan(0);
    const a2 = await runWith([V('V', weak)], [], 'gaussian', 2.0);
    const b2 = await runWith([], [M], 'gaussian', 2.0);
    const c2 = await runWith([V('V', weak)], [M], 'gaussian', 2.0);
    expect(await expectComposed(c2, [a2, b2], (inside) => (inside[1] ? 1 : 0))).toBeGreaterThan(0);
  }, timeout(30_000));

  it('UT-1104 c. 方式は強さより先: V モザイク 1.0° と M ぼかす 5.0° は重なりを V のモザイク', async () => {
    const mosaic: PanoProc = { method: 'mosaic', strengthDeg: 1, fillColor: '#808080' };
    const a = await runWith([V('V', mosaic)], [], 'gaussian', 5.0);
    const b = await runWith([], [M], 'gaussian', 5.0);
    const c = await runWith([V('V', mosaic)], [M], 'gaussian', 5.0);
    expect(await expectComposed(c, [a, b], (inside) => (inside[0] ? 0 : 1))).toBeGreaterThan(0);
  }, timeout(30_000));

  it('UT-1104 d. べた塗りどうしは一覧の後ろ: V 赤と M 青は重なりを青(2D マスクはボリュームの後ろ)、fills は V と M の 2 件', async () => {
    const red: PanoProc = { method: 'fill', strengthDeg: 1, fillColor: '#ff0000' };
    const a = await runWith([V('V', red)], [], 'fill', null, '#0000ff');
    const b = await runWith([], [M], 'fill', null, '#0000ff');
    const c = await runWith([V('V', red)], [M], 'fill', null, '#0000ff');
    expect(await expectComposed(c, [a, b], (inside) => (inside[1] ? 1 : 0))).toBeGreaterThan(0);
    expect(c.outcome.changed && c.outcome.fills).toEqual([
      { ids: ['V'], rgb: [255, 0, 0] },
      { ids: ['M'], rgb: [0, 0, 255] },
    ]);
  }, timeout(30_000));

  it('UT-1104 e. 同じ柱の V1 赤・V2 緑は全部が V2 の緑で、fills は V2 だけ', async () => {
    const red: PanoProc = { method: 'fill', strengthDeg: 1, fillColor: '#ff0000' };
    const green: PanoProc = { method: 'fill', strengthDeg: 1, fillColor: '#00ff00' };
    const b = await runWith([V('V2', green)], [], 'gaussian', 1.0);
    const c = await runWith([V('V1', red), V('V2', green)], [], 'gaussian', 1.0);
    await expectComposed(c, [b], () => 0);
    expect([...c.pixels.keys()].sort((x, y) => x - y)).toEqual([...b.pixels.keys()].sort((x, y) => x - y));
    expect(c.outcome.changed && c.outcome.fills).toEqual([{ ids: ['V2'], rgb: [0, 255, 0] }]);
    expect(c.outcome.hits).toEqual({ volumes: ['V1', 'V2'], masks2d: [] });
  }, timeout(30_000));
});
