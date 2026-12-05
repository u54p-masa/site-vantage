// 上面図の計算(詳細設計 §76.1)。bundle-editor の test/reader/top-view.test.ts から白黒の所を移し(色の試験 UT-2067〜UT-2071 は移さない)、
// 黒の画素・墨・YAML・spacing の試験を足した。test-unit/top-view.yml の UT-9809〜UT-9828 と UT-9973。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  TOP_VIEW_MAX_SIDE,
  TOP_VIEW_SPACING_DIVISOR,
  TopViewCanvas,
  buildTopView,
  cloudSpacing,
  encodeRgbaPng,
  pickTopViewNodes,
  scalePositions,
  topViewFloorZ,
  topViewYaml,
  type TopViewImage,
  type TopViewSource,
} from '../../../src/main/bundle/reader/top-view.ts';
import { parseGridmapYaml } from '../../../src/main/viewer/gridmap.ts';
import { gridmapInk } from '../../../src/renderer/view/floor-map-raster.ts';
import { decodeRgbaPng } from './rgba-png.ts';

const node = (name: string, pointCount: number) => ({ name, pointCount });
/** 点(x, y, 個数)を床の高さ 0 の範囲に入れて図にする。 */
function image(points: readonly (readonly [number, number, number?])[], spacing: number, level: number): TopViewImage {
  const flat: number[] = [];
  for (const [x, y, n = 1] of points) for (let i = 0; i < n; i++) flat.push(x, y, 0);
  const canvas = new TopViewCanvas(flat.length / 3, 0);
  canvas.add(flat);
  return canvas.finish(spacing, level)!;
}
const alphaAt = (img: TopViewImage, i: number, j: number): number => img.rgba[(j * img.width + i) * 4 + 3]!;
const near = (a: number, b: number, tolerance: number): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance);
const READER_DIR = 'src/main/bundle/reader';

describe('UT-9809 pickTopViewNodes は累計が 500 万点を超えない最も深い段を選び、根の段は超えても使い、点の数 0 を除く', () => {
  const A = [node('r', 1_000), node('r0', 2_000_000), node('r00', 2_999_000), node('r000', 1)];
  it('UT-9809 a〜d', () => {
    const a = pickTopViewNodes(A);
    expect(a).toEqual({ level: 2, names: ['r', 'r0', 'r00'] });
    const b = pickTopViewNodes([node('r', 1_000), node('r0', 2_000_000), node('r00', 2_999_001)]);
    expect(b).toEqual({ level: 1, names: ['r', 'r0'] });
    expect(pickTopViewNodes([node('r', 6_000_000), node('r0', 1)])).toEqual({ level: 0, names: ['r'] });
    const d = pickTopViewNodes([...A, node('r77', 0)]);
    expect(d.level).toBe(2);
    expect(new Set(d.names)).toEqual(new Set(['r', 'r0', 'r00']));
  });
});

describe('UT-9810 pickTopViewNodes の枝: すべて 0 点・段の抜け・ノード 1 つ', () => {
  it('UT-9810 a〜c', () => {
    expect(pickTopViewNodes([node('r', 0), node('r0', 0)]).names).toEqual([]);
    expect(pickTopViewNodes([node('r', 5)])).toEqual({ level: 0, names: ['r'] });
    expect(pickTopViewNodes([node('r', 5), node('r00', 5)])).toEqual({ level: 2, names: ['r', 'r00'] });
  });
});

describe('UT-9811 topViewFloorZ は footprint の z(無ければ position の z − 1.7)の中央値で、空なら null', () => {
  const at = (z: number) => ({ footprint: [0, 0, z], position: [0, 0, 99] });
  const head = (z: number) => ({ footprint: null, position: [0, 0, z] });
  it('UT-9811 a〜e', () => {
    expect(topViewFloorZ([at(3), at(1), at(2)])).toBe(2);
    expect(topViewFloorZ([at(1), at(2), at(3), at(10)])).toBe(2.5);
    near(topViewFloorZ([head(2.7)])!, 1, 1e-9);
    near(topViewFloorZ([at(1), head(3.7), at(5)])!, 2, 1e-9);
    expect(topViewFloorZ([])).toBeNull();
  });
});

describe('UT-9812 TopViewCanvas.add は床の高さ − 0.2 以上 + 2.0 以下の点だけ溜め、点が無ければ finish は null', () => {
  const IN = [0, 0, 9.8, 3, 3, 12];
  const OUT = [5, 5, 9.79, 6, 6, 12.01];
  it('UT-9812 a〜d', () => {
    const run = (...adds: number[][]) => {
      const c = new TopViewCanvas(4, 10);
      for (const a of adds) c.add(a);
      return c.finish(1, 0);
    };
    const a = run(IN)!;
    let filled = 0;
    for (let k = 3; k < a.rgba.length; k += 4) if (a.rgba[k]! > 0) filled++;
    expect(filled).toBe(2);
    expect(run(OUT)).toBeNull();
    const c = run(IN, OUT)!;
    expect(c.origin).toEqual(a.origin);
    expect(c.rgba).toEqual(a.rgba);
    expect(run()).toBeNull();
  });
});

describe('UT-9813 図の res は段の間隔の 1.5 倍で、0.02 を下回らず、長い辺が 4096 px に収まるよう広げる', () => {
  it('UT-9813 a〜f', () => {
    near(image([[0, 0], [1, 1]], 0.32, 2).resolution, 0.12, 1e-12);
    near(image([[0, 0], [1, 1]], 0.01, 0).resolution, 0.02, 1e-12);
    const c = image([[0, 0], [384, 10]], 1, 4);
    near(c.resolution, 0.09375, 1e-12);
    expect(c.width).toBe(4096);
    const d = image([[0, 0], [384.1, 10]], 1, 4);
    expect(d.width).toBe(4096);
    near(d.resolution, 384.1 / 4096, 1e-12);
    const e = image([[0, 0], [10, 384.1]], 1, 4);
    expect(e.height).toBe(4096);
    const f = image([[0, 0], [1000, 100]], 0.32, 2);
    expect([f.width, f.height]).toEqual([TOP_VIEW_MAX_SIDE, 410]);
  });
});

describe('UT-9814 画素は上の y ほど上の行に入り、丸めの分は端へ寄せ、origin は外接矩形の最小で回転 0。RGB は黒', () => {
  const PTS = [[0, 0, 1], [3, 0, 4], [0, 3, 9], [1.6, 1.6, 16]] as const;
  it('UT-9814 a〜c', () => {
    const a = image(PTS, 2, 1);
    expect([a.width, a.height]).toEqual([2, 2]);
    expect(a.origin).toEqual([0, 0, 0]);
    for (const [i, j, alpha] of [[0, 1, 64], [1, 1, 128], [0, 0, 191], [1, 0, 255]] as const) {
      near(alphaAt(a, i, j), alpha, 1);
      expect([...a.rgba.subarray((j * 2 + i) * 4, (j * 2 + i) * 4 + 3)]).toEqual([0, 0, 0]);
    }
    const b = image(PTS.map(([x, y, n]) => [x - 10, y + 5, n] as const), 2, 1);
    expect(b.origin).toEqual([-10, 5, 0]);
    expect(b.rgba).toEqual(a.rgba);
    const c = image([[7, 8]], 2, 1);
    expect([c.width, c.height]).toEqual([1, 1]);
  });
});

describe('UT-9815 不透明度は 95 パーセンタイル(nearest-rank)を 1 とした比の平方根で頭打ちし、点の入った画素の α は 1 以上、空の画素は 0', () => {
  it('UT-9815 a・b', () => {
    // 1 px = 1 m の図の x に、点の数 n の画素を並べる(x = 22 の端の点で空の画素を作る)。
    const pts = Array.from({ length: 20 }, (_, k) => [k, 0, k + 1] as const);
    const a = image(pts.concat([[22, 0, 1]] as never), 2 / 3, 0);
    expect(a.resolution).toBe(1);
    // 点の数 1 が 2 画素になるので、nearest-rank は 21 画素の 20 番目 = 19。
    for (const [x, alpha] of [[19, 255], [18, 255], [3, 117], [0, 58], [20, 0]] as const) near(alphaAt(a, x, 0), alpha, alpha === 0 ? 0 : 1);
    const b = new TopViewCanvas(1_400_001, 0);
    const flat = new Float64Array(1_400_001 * 3);
    for (let k = 0; k < 1_400_000; k++) flat[k * 3] = k % 20;
    flat[1_400_000 * 3] = 22;
    b.add(flat);
    const img = b.finish(2 / 3, 0)!;
    expect(alphaAt(img, 21, 0)).toBe(1);
  });
});

describe('UT-9816 encodeRgbaPng は 8 ビット RGBA・インターレース無しの正しい PNG を書く', () => {
  it('UT-9816 a・b', () => {
    for (const [w, h] of [[1, 1], [3, 2]] as const) {
      const rgba = Uint8Array.from({ length: w * h * 4 }, (_, k) => (k * 37 + 11) % 256);
      const png = encodeRgbaPng(w, h, rgba);
      const read = decodeRgbaPng(png);
      expect([read.width, read.height, read.colorType, read.depth]).toEqual([w, h, 6, 8]);
      expect([...read.data]).toEqual([...rgba]);
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const view = new DataView(png.buffer, png.byteOffset, png.length);
      expect([png[24], png[25], png[28]]).toEqual([8, 6, 0]);
      for (let at = 8; at < png.length; ) {
        const len = view.getUint32(at);
        expect(view.getUint32(at + 8 + len)).toBe(crc32(png.subarray(at + 4, at + 8 + len)));
        at += 12 + len;
      }
      // PNG だけの領域(所有権を移せる)。
      expect([png.byteOffset, png.buffer.byteLength]).toEqual([0, png.length]);
    }
  });
});

describe('UT-9817 読み取りプロセスの上面図のコードは sharp を読み込まない', () => {
  it('UT-9817 原文', () => {
    for (const f of ['top-view.ts', 'top-view-host.ts', 'top-view-worker.ts']) expect(readFileSync(join(process.cwd(), READER_DIR, f), 'utf8')).not.toMatch(/from 'sharp'|import\('sharp'\)/);
  });
});

describe('UT-9818 scalePositions は整数の座標の軸ごとに scale と offset を当てる', () => {
  it('UT-9818 値と空', () => {
    const out = scalePositions([1, 2, 3, -4, 5, 6], [0.1, 0.01, 0.001], [10, 20, 30]);
    [10.1, 20.02, 30.003, 9.6, 20.05, 30.006].forEach((v, i) => near(out[i]!, v, 1e-9));
    expect(scalePositions([], [1, 1, 1], [0, 0, 0])).toHaveLength(0);
  });
});

/** 位置を読む口を持つ材料。 */
function source(over: Partial<TopViewSource> & Pick<TopViewSource, 'nodes'>): TopViewSource {
  return { spacing: 1, scale: [1, 1, 1], offset: [0, 0, 0], floorZ: 0, stopping: () => false, readNode: async () => [], ...over };
}

describe('UT-9819 buildTopView は選んだノードだけを順に読み、高さの範囲の点で図を作って done を返す', () => {
  it('UT-9819 読む順と結果', async () => {
    const read = vi.fn(async (name: string) => (name === 'r' ? [0, 0, 0, 8, 0, 0] : [0, 8, 0, 8, 8, 100]));
    const result = await buildTopView(source({ nodes: [node('r', 2), node('r0', 2), node('r00', 5_000_000)], spacing: 4 / 3, scale: [0.5, 0.5, 0.5], offset: [1, 2, 0], readNode: read }));
    expect(read.mock.calls).toEqual([['r', 2], ['r0', 2]]);
    if (result?.t !== 'done') throw new Error(`done でない: ${result?.t}`);
    expect(Object.keys(result).sort()).toEqual(['origin', 'png', 'resolution', 't']);
    // 段 1 の間隔 2/3 × 1.5 = 1 m。xy は 1〜5・2〜6(高さ 50 の点は外れる)。
    expect(result.resolution).toBeCloseTo(1, 12);
    expect(result.origin).toEqual([1, 2, 0]);
    const png = decodeRgbaPng(result.png);
    expect([png.width, png.height]).toEqual([4, 4]);
    let filled = 0;
    for (let k = 3; k < png.data.length; k += 4) if (png.data[k]! > 0) filled++;
    expect(filled).toBe(3);
  });
});

describe('UT-9820 buildTopView は 1 ノードでも読めなければ failed で、後のノードを読まず図を返さない', () => {
  it('UT-9820 途中の失敗', async () => {
    const read = vi.fn(async (name: string) => {
      if (name === 'r0') throw new Error('読めない');
      return [0, 0, 0];
    });
    expect(await buildTopView(source({ nodes: [node('r', 1), node('r0', 1), node('r1', 1)], readNode: read }))).toEqual({ t: 'failed' });
    expect(read.mock.calls.map((c) => c[0])).toEqual(['r', 'r0']);
  });
});

describe('UT-9821 buildTopView は高さの範囲に点が無ければ empty を返す', () => {
  it('UT-9821 a・b', async () => {
    expect(await buildTopView(source({ nodes: [node('r', 1)], readNode: async () => [0, 0, 5] }))).toEqual({ t: 'empty' });
    const read = vi.fn(async () => []);
    expect(await buildTopView(source({ nodes: [node('r', 0)], readNode: read }))).toEqual({ t: 'empty' });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('UT-9822 buildTopView はノードの間で止める印を見て、止めるなら null を返し以後を読まない', () => {
  it('UT-9822 a・b', async () => {
    const read = vi.fn(async () => [0, 0, 0]);
    expect(await buildTopView(source({ nodes: [node('r', 1), node('r0', 1)], readNode: read, stopping: () => true }))).toBeNull();
    expect(read).not.toHaveBeenCalled();
    let reads = 0;
    const second = vi.fn(async () => (reads++, [0, 0, 0]));
    expect(await buildTopView(source({ nodes: [node('r', 1), node('r0', 1)], readNode: second, stopping: () => reads > 0 }))).toBeNull();
    expect(second.mock.calls.map((c: unknown[]) => c[0])).toEqual(['r']);
  });
});

describe('UT-9850 buildTopView は最後のノードを読んだ後も、図を作る前と PNG にする前に止める印を見て、止めるなら null を返す', () => {
  it('UT-9850 a・b', async () => {
    let reads = 0;
    const read = async () => (reads++, [0, 0, 0]);
    expect(await buildTopView(source({ nodes: [node('r', 1)], readNode: read, stopping: () => reads > 0 }))).toBeNull();
    let calls = 0;
    // 1 回目(ノードの前)は通し、2 回目(finish の前)は通し、3 回目(PNG の前)で止める。
    expect(await buildTopView(source({ nodes: [node('r', 1)], readNode: async () => [0, 0, 0], stopping: () => ++calls > 2 }))).toBeNull();
  });
});

describe('UT-9823 worker の入口は配線だけで、座標の計算とノードの読みの判定を持たず、spacing は cloudSpacing で求める', () => {
  it('UT-9823 原文', () => {
    const src = readFileSync(join(process.cwd(), READER_DIR, 'top-view-worker.ts'), 'utf8');
    expect(src).toContain('buildTopView(');
    expect(src).toContain('cloudSpacing(data.metadataText)');
    expect(src).toContain("from './be-read.ts'");
    for (const name of ['TopViewCanvas', 'scalePositions', 'pickTopViewNodes', 'colorPng', 'colorDivisor']) expect(src).not.toContain(name);
  });
});

describe('UT-9824 TopViewCanvas の枝: 幅 0 の範囲・確保の上限ちょうどの点数・1 点の下限 1 px・縦横どちらで上限に当たるか', () => {
  const sumAlpha = (img: TopViewImage): number => {
    let s = 0;
    for (let k = 3; k < img.rgba.length; k += 4) s += img.rgba[k]!;
    return s;
  };
  it('UT-9824 a〜d', () => {
    const a = image([[1, 0], [1, 5]], 2 / 3, 0);
    expect(a.width).toBe(1);
    expect(sumAlpha(a)).toBeGreaterThan(0);
    const b = image([[0, 1], [5, 1]], 2 / 3, 0);
    expect(b.height).toBe(1);
    expect(sumAlpha(b)).toBeGreaterThan(0);
    const c = new TopViewCanvas(3, 0);
    c.add([0, 0, 0, 1, 0, 0, 3, 0, 0]);
    const ci = c.finish(2 / 3, 0)!;
    expect(ci.rgba.filter((_, k) => k % 4 === 3 && ci.rgba[k]! > 0)).toHaveLength(3);
    const d = image([[3, 3], [3, 3]], 2 / 3, 0);
    expect([d.width, d.height]).toEqual([1, 1]);
    expect(sumAlpha(d)).toBeGreaterThan(0);
  });
});

/** 1 px = 1 m の 1 行の図: x = 0 に 1 点、x = 1 は空、x = 3(端へ寄せて 2 の画素)に 5 点。 */
const ROW = (): TopViewImage => image([[0, 0, 1], [3, 0, 5]], 2 / 3, 0);

describe('UT-9825 画素は RGB が黒(0, 0, 0)で、点の入った画素の α は 1 以上、点の無い画素の α は 0', () => {
  it('UT-9825 finish の rgba', () => {
    const img = ROW();
    expect([img.width, img.height]).toEqual([3, 1]);
    const px = (i: number): number[] => [...img.rgba.subarray(i * 4, i * 4 + 4)];
    for (const i of [0, 1, 2]) expect(px(i).slice(0, 3)).toEqual([0, 0, 0]);
    expect(px(0)[3]).toBeGreaterThanOrEqual(1);
    expect(px(2)[3]).toBeGreaterThanOrEqual(1);
    expect(px(1)[3]).toBe(0);
  });
});

describe('UT-9826 その rgba を gridmapInk に通すと、点の入った画素の墨は 0 より大きく、点の無い画素は 0', () => {
  it('UT-9826 墨', () => {
    const img = ROW();
    const ink = gridmapInk(img.rgba, img.width, img.height);
    expect(ink[0]).toBeGreaterThan(0);
    expect(ink[2]).toBeGreaterThan(0);
    expect(ink[1]).toBe(0);
  });
});

describe('UT-9827 topViewYaml は parseGridmapYaml が読み戻せる 2 行で、負の数・指数の形の数も同じ値に戻る', () => {
  it('UT-9827 a〜c', () => {
    expect(topViewYaml(0.0215, [-12.5, 3.25, 0])).toBe('resolution: 0.0215\norigin: [-12.5, 3.25, 0]\n');
    expect(parseGridmapYaml(topViewYaml(0.0215, [-12.5, 3.25, 0]))).toEqual({ resolution: 0.0215, origin: [-12.5, 3.25, 0] });
    expect(parseGridmapYaml(topViewYaml(1e-7, [-3e-7, 2.5e21, 0]))).toEqual({ resolution: 1e-7, origin: [-3e-7, 2.5e21, 0] });
  });
});

describe('UT-9828 cloudSpacing は metadata.json の spacing が正の有限の数ならそれ、でなければ外接箱の最大の辺 ÷ 128。外接箱が読めなければ投げる', () => {
  const BOX = { min: [0, 0, 0], max: [12.8, 25.6, 6.4] };
  const meta = (o: Record<string, unknown>): string => JSON.stringify(o);
  it('UT-9828 a〜d', () => {
    expect(TOP_VIEW_SPACING_DIVISOR).toBe(128);
    expect(cloudSpacing(meta({ spacing: 0.5, boundingBox: BOX }))).toBe(0.5);
    for (const spacing of [undefined, 0, -1, 'x', null]) near(cloudSpacing(meta({ spacing, boundingBox: BOX })), 0.2, 1e-12);
    // 外接箱が読めなければ spacing があっても投げる(bundle-editor の readCloudExtras と同じ)。
    for (const text of [meta({ spacing: 0.5 }), meta({ spacing: 0.5, boundingBox: { min: [0, 0], max: [1, 1, 1] } }), meta({ boundingBox: { min: [0, 0, 0], max: [1, 1, Infinity] } }), '[]', 'null', '{'])
      expect(() => cloudSpacing(text), text).toThrow();
  });
});

describe('UT-9973 白黒の上面図の PNG のバイト列を固定の値で留める(IHDR・復号した IDAT・IEND。詳細設計 §76.1.2)', () => {
  it('UT-9973 UT-9814 の 2 × 2 の図', () => {
    const a = image([[0, 0, 1], [3, 0, 4], [0, 3, 9], [1.6, 1.6, 16]], 2, 1);
    const png = encodeRgbaPng(a.width, a.height, a.rgba);
    const chunks: { type: string; data: Buffer; raw: Buffer }[] = [];
    const view = new DataView(png.buffer, png.byteOffset, png.length);
    for (let at = 8; at < png.length; ) {
      const len = view.getUint32(at);
      chunks.push({ type: Buffer.from(png.subarray(at + 4, at + 8)).toString('latin1'), data: Buffer.from(png.subarray(at + 8, at + 8 + len)), raw: Buffer.from(png.subarray(at, at + 12 + len)) });
      at += 12 + len;
    }
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    // 圧縮の出力は zlib の作り(機械の SIMD など)で替わりうるので、IDAT は復号した値(行ごとのフィルタ 0 と RGBA)で留める。
    expect(chunks[0]!.raw.toString('hex')).toBe('0000000d494844520000000200000002080600000072b60d24');
    // 上の行(y の大きい行)が α 191・255、下の行が 64・128 で、RGB は黒(0, 0, 0)。
    expect(inflateSync(chunks[1]!.data).toString('hex')).toBe('00000000bf000000ff000000004000000080');
    expect(chunks[2]!.raw.toString('hex')).toBe('0000000049454e44ae426082');
  });
});
