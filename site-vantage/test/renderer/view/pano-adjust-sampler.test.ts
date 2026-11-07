// パノラマの画質調整の写真の統計の取り方(詳細設計 §68.6。単体試験仕様 test-unit/pano-adjust.yml の UT-7314〜UT-7317)。
// UT-7314〜UT-7316 は mmview2 の pano-adjust-sampler.spec.ts(UT-37〜UT-39)の期待値の写し。キャンバスの代わりに、決めた画素を返す偽の文脈を ctx2d で渡す。
import { describe, expect, it } from 'vitest';
import { DEFAULT_NOISE, PANO_TILE_PX, measurePano, panoTiles, pickTiles, sampleCast, sampleHistogram, sampleNoise, type SamplerContextFactory, type TileImage } from '../../../src/renderer/view/pano-adjust-sampler.ts';

/** すべての画素が同じ色を返す文脈。throwFor の画像は描くと例外。perImage は画像ごとの色。 */
function stubCtx(rgba: [number, number, number, number], throwFor: unknown = null, perImage?: Map<unknown, number[]>): { ctx2d: SamplerContextFactory; drawn: unknown[] } {
  const drawn: unknown[] = [];
  let last: unknown = null;
  const ctx2d: SamplerContextFactory = () => ({
    clearRect: () => undefined,
    drawImage: (image: CanvasImageSource) => {
      if (image === throwFor) throw new Error('closed');
      drawn.push(image);
      last = image;
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const color = perImage?.get(last) ?? rgba;
      for (let i = 0; i < data.length; i += 4) data.set(color, i);
      return { data };
    },
  });
  return { ctx2d, drawn };
}

const img = (id: number, width = 1024, height = 512): CanvasImageSource & { width: number; height: number } => ({ id, width, height }) as unknown as CanvasImageSource & { width: number; height: number };
const tile = (width: number, id = width): TileImage => ({ image: img(id), sx: 0, sy: 0, sw: width, sh: width, width });

describe('UT-7314 タイルは 256 px 以上だけを、幅の大きい順に重複なく使い、ヒストグラムは大きい順に 8 枚まで', () => {
  it('選び方とヒストグラム', () => {
    const a = tile(512, 1);
    const dup = { ...a };
    expect(pickTiles([tile(128), a, tile(2048, 2), dup]).map((t) => t.width)).toEqual([2048, 512]);
    // 同じ画像の別の区画は重複にしない
    expect(pickTiles([a, { ...a, sx: 512 }])).toHaveLength(2);
    const { ctx2d, drawn } = stubCtx([51, 51, 51, 255]);
    const tiles = Array.from({ length: 10 }, (_, i) => tile(256 + i, i));
    const hist = sampleHistogram(tiles, ctx2d);
    expect(drawn).toHaveLength(8);
    expect(hist).not.toBeNull();
    expect(hist![51]).toBe(96 * 96 * 8);
  });

  it('透明な画素は数えず、画素が 500 以下・読めない画像だけなら null', () => {
    expect(sampleHistogram([tile(1024)], stubCtx([10, 10, 10, 0]).ctx2d)).toBeNull();
    const bad = tile(1024, 9);
    expect(sampleHistogram([bad], stubCtx([10, 10, 10, 255], bad.image).ctx2d)).toBeNull();
    expect(sampleHistogram([], stubCtx([10, 10, 10, 255]).ctx2d)).toBeNull();
  });
});

describe('UT-7315 ノイズ量は暗い所(0.45 以下)の隣り合う画素の差の中央値で、明るい所しか無ければ測れない', () => {
  it('暗い一様な画素は差 0 → 下限 0.004、明るい画素だけなら null', () => {
    expect(sampleNoise([tile(1024)], stubCtx([40, 40, 40, 255]).ctx2d)).toBe(0.004);
    expect(sampleNoise([tile(1024)], stubCtx([200, 200, 200, 255]).ctx2d)).toBeNull();
    expect(sampleNoise([tile(128)], stubCtx([40, 40, 40, 255]).ctx2d)).toBeNull();
    const bad = tile(1024, 9);
    expect(sampleNoise([bad], stubCtx([40, 40, 40, 255], bad.image).ctx2d)).toBeNull();
  });
});

describe('UT-7316 色かぶりの倍率は中間調(0.06〜0.9)の画素の各色の平均から求める', () => {
  it('緑かぶり', () => {
    const gain = sampleCast([tile(1024)], stubCtx([100, 140, 100, 255]).ctx2d);
    const lum = 0.299 * 100 + 0.587 * 140 + 0.114 * 100;
    expect(gain.x).toBeCloseTo(lum / 100, 6);
    expect(gain.y).toBeCloseTo(lum / 140, 6);
    expect(gain.z).toBeCloseTo(lum / 100, 6);
  });

  it('中間調の画素が無ければ・キャンバスが使えなければ・読めなければ補正なし', () => {
    expect(sampleCast([tile(1024)], stubCtx([250, 250, 250, 255]).ctx2d)).toEqual({ x: 1, y: 1, z: 1 });
    const none: SamplerContextFactory = () => null;
    expect(sampleCast([tile(1024)], none)).toEqual({ x: 1, y: 1, z: 1 });
    expect(sampleHistogram([tile(1024)], none)).toBeNull();
    expect(sampleNoise([tile(1024)], none)).toBeNull();
    const bad = tile(1024, 9);
    expect(sampleCast([bad, tile(128)], stubCtx([100, 140, 100, 255], bad.image).ctx2d)).toEqual({ x: 1, y: 1, z: 1 });
  });
});

describe('UT-7317 写真は 512 px 角の区画(横 1〜8・縦 横の半分)に分け、赤道に近い段から市松の順に並べ、1 枚の統計を測る', () => {
  it('区画の分け方と並び', () => {
    expect(PANO_TILE_PX).toBe(512);
    const fine = panoTiles(img(1, 4096, 2048));
    expect(fine).toHaveLength(32);
    expect(fine.every((t) => t.sw === 512 && t.sh === 512 && t.width === 512)).toBe(true);
    // 先頭の 8 枚は赤道を挟む 2 段の市松で、経度の 8 列を 1 枚ずつ覆う
    const first = fine.slice(0, 8);
    expect(new Set(first.map((t) => t.sx))).toEqual(new Set([0, 512, 1024, 1536, 2048, 2560, 3072, 3584]));
    expect(new Set(first.map((t) => t.sy))).toEqual(new Set([512, 1024]));
    // 真上・真下の段は最後
    expect(fine.slice(16).every((t) => t.sy === 0 || t.sy === 1536)).toBe(true);
    expect(panoTiles(img(2, 1024, 512)).map((t) => [t.sx, t.sy, t.sw, t.sh])).toEqual([
      [0, 0, 512, 512],
      [512, 0, 512, 512],
    ]);
    expect(panoTiles(img(3, 300, 150))).toEqual([{ image: expect.anything(), sx: 0, sy: 0, sw: 300, sh: 150, width: 300 }]);
    expect(panoTiles(img(4, 0, 0))).toEqual([]);
    expect(panoTiles(img(5, 9000, 4500))).toHaveLength(32);
  });
  it('1 枚の統計', () => {
    const m = measurePano(img(1, 4096, 2048), stubCtx([51, 51, 51, 255]).ctx2d);
    expect(m).not.toBeNull();
    expect(m!.stats.median).toBeCloseTo(51 / 255, 10);
    expect(m!.stats.noise).toBe(0.004);
    expect(m!.hist[51]).toBe(96 * 96 * 8);
    // ノイズが測れない(明るいだけ)なら既定の 0.02、ヒストグラムが取れなければ null
    expect(measurePano(img(1, 4096, 2048), stubCtx([200, 200, 200, 255]).ctx2d)!.stats.noise).toBe(DEFAULT_NOISE);
    expect(measurePano(img(1, 4096, 2048), () => null)).toBeNull();
    expect(measurePano(img(1, 200, 100), stubCtx([51, 51, 51, 255]).ctx2d)).toBeNull();
  });
});
