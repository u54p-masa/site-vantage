// reader/top-view.ts(詳細設計 §2.34.5・§4.75.6。test-unit/nvd-top-view.yml の UT-2011〜UT-2018・UT-2040〜UT-2045・UT-2067〜UT-2071・UT-W350・UT-W351)。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { decode } from 'fast-png';
import { describe, expect, it, vi } from 'vitest';
import { TOP_VIEW_MAX_SIDE, TopViewCanvas, buildTopView, encodeRgbaPng, pickTopViewNodes, scalePositions, topViewFloorZ, type TopViewImage, type TopViewSource } from '../../src/reader/top-view.ts';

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

describe('UT-2011 pickTopViewNodes は累計が 500 万点を超えない最も深い段を選び、根の段は超えても使い、点の数 0 を除く', () => {
  const A = [node('r', 1_000), node('r0', 2_000_000), node('r00', 2_999_000), node('r000', 1)];
  it('UT-2011 a〜d', () => {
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

describe('UT-W351 pickTopViewNodes の枝: すべて 0 点・段の抜け・ノード 1 つ', () => {
  it('UT-W351 a〜c', () => {
    expect(pickTopViewNodes([node('r', 0), node('r0', 0)]).names).toEqual([]);
    expect(pickTopViewNodes([node('r', 5)])).toEqual({ level: 0, names: ['r'] });
    expect(pickTopViewNodes([node('r', 5), node('r00', 5)])).toEqual({ level: 2, names: ['r', 'r00'] });
  });
});

describe('UT-2012 topViewFloorZ は footprint の z(無ければ position の z − 1.7)の中央値で、空なら null', () => {
  const at = (z: number) => ({ footprint: [0, 0, z], position: [0, 0, 99] });
  const head = (z: number) => ({ footprint: null, position: [0, 0, z] });
  it('UT-2012 a〜e', () => {
    expect(topViewFloorZ([at(3), at(1), at(2)])).toBe(2);
    expect(topViewFloorZ([at(1), at(2), at(3), at(10)])).toBe(2.5);
    near(topViewFloorZ([head(2.7)])!, 1, 1e-9);
    near(topViewFloorZ([at(1), head(3.7), at(5)])!, 2, 1e-9);
    expect(topViewFloorZ([])).toBeNull();
  });
});

describe('UT-2013 TopViewCanvas.add は床の高さ − 0.2 以上 + 2.0 以下の点だけ溜め、点が無ければ finish は null', () => {
  const IN = [0, 0, 9.8, 3, 3, 12];
  const OUT = [5, 5, 9.79, 6, 6, 12.01];
  it('UT-2013 a〜d', () => {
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

describe('UT-2014 図の res は段の間隔の 1.5 倍で、0.02 を下回らず、長い辺が 4096 px に収まるよう広げる', () => {
  it('UT-2014 a〜f', () => {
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

describe('UT-2015 画素は上の y ほど上の行に入り、丸めの分は端へ寄せ、origin は外接矩形の最小で回転 0', () => {
  const PTS = [[0, 0, 1], [3, 0, 4], [0, 3, 9], [1.6, 1.6, 16]] as const;
  it('UT-2015 a〜c', () => {
    const a = image(PTS, 2, 1);
    expect([a.width, a.height]).toEqual([2, 2]);
    expect(a.origin).toEqual([0, 0, 0]);
    for (const [i, j, alpha] of [[0, 1, 64], [1, 1, 128], [0, 0, 191], [1, 0, 255]] as const) {
      near(alphaAt(a, i, j), alpha, 1);
      expect([...a.rgba.subarray((j * 2 + i) * 4, (j * 2 + i) * 4 + 3)]).toEqual([255, 255, 255]);
    }
    const b = image(PTS.map(([x, y, n]) => [x - 10, y + 5, n] as const), 2, 1);
    expect(b.origin).toEqual([-10, 5, 0]);
    expect(b.rgba).toEqual(a.rgba);
    const c = image([[7, 8]], 2, 1);
    expect([c.width, c.height]).toEqual([1, 1]);
  });
});

describe('UT-2016 不透明度は 95 パーセンタイル(nearest-rank)を 1 とした比の平方根で頭打ちし、点の入った画素の α は 1 以上、空の画素は 0', () => {
  it('UT-2016 a・b', () => {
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

describe('UT-2017 encodeRgbaPng は 8 ビット RGBA・インターレース無しの正しい PNG を書く', () => {
  it('UT-2017 a・b', () => {
    for (const [w, h] of [[1, 1], [3, 2]] as const) {
      const rgba = Uint8Array.from({ length: w * h * 4 }, (_, k) => (k * 37 + 11) % 256);
      const png = encodeRgbaPng(w, h, rgba);
      const read = decode(png);
      expect([read.width, read.height, read.channels, read.depth]).toEqual([w, h, 4, 8]);
      expect([...read.data]).toEqual([...rgba]);
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const view = new DataView(png.buffer, png.byteOffset, png.length);
      expect([png[24], png[25], png[28]]).toEqual([8, 6, 0]);
      for (let at = 8; at < png.length; ) {
        const len = view.getUint32(at);
        expect(view.getUint32(at + 8 + len)).toBe(crc32(png.subarray(at + 4, at + 8 + len)));
        at += 12 + len;
      }
    }
  });
});

describe('UT-2018 読み取りプロセスの上面図のコードは sharp を読み込まない', () => {
  it('UT-2018 原文', () => {
    for (const f of ['top-view.ts', 'top-view-host.ts', 'top-view-worker.ts']) expect(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/reader', f), 'utf8')).not.toMatch(/from 'sharp'|import\('sharp'\)/);
  });
});

describe('UT-2040 scalePositions は整数の座標の軸ごとに scale と offset を当てる', () => {
  it('UT-2040 値と空', () => {
    const out = scalePositions([1, 2, 3, -4, 5, 6], [0.1, 0.01, 0.001], [10, 20, 30]);
    [10.1, 20.02, 30.003, 9.6, 20.05, 30.006].forEach((v, i) => near(out[i]!, v, 1e-9));
    expect(scalePositions([], [1, 1, 1], [0, 0, 0])).toHaveLength(0);
  });
});

/** 位置だけを読む口を持つ材料(色の属性が無い点群)。 */
function source(over: Partial<TopViewSource> & Pick<TopViewSource, 'nodes'> & { readPositions(name: string, pointCount: number): Promise<ArrayLike<number>> }): TopViewSource {
  const { readPositions, ...rest } = over;
  return { spacing: 1, scale: [1, 1, 1], offset: [0, 0, 0], floorZ: 0, colorDivisor: null, stopping: () => false, readNode: async (name, pointCount) => ({ positions: await readPositions(name, pointCount), colors: null }), ...rest };
}

describe('UT-2041 buildTopView は選んだノードだけを順に読み、高さの範囲の点で図を作って done を返す', () => {
  it('UT-2041 読む順と結果', async () => {
    const read = vi.fn(async (name: string) => (name === 'r' ? [0, 0, 0, 8, 0, 0] : [0, 8, 0, 8, 8, 100]));
    const result = await buildTopView(source({ nodes: [node('r', 2), node('r0', 2), node('r00', 5_000_000)], spacing: 4 / 3, scale: [0.5, 0.5, 0.5], offset: [1, 2, 0], readPositions: read }));
    expect(read.mock.calls).toEqual([['r', 2], ['r0', 2]]);
    if (result?.t !== 'done') throw new Error(`done でない: ${result?.t}`);
    // 段 1 の間隔 2/3 × 1.5 = 1 m。xy は 1〜5・2〜6(高さ 50 の点は外れる)。
    expect(result.resolution).toBeCloseTo(1, 12);
    expect(result.origin).toEqual([1, 2, 0]);
    const png = decode(result.png);
    expect([png.width, png.height]).toEqual([4, 4]);
    let filled = 0;
    for (let k = 3; k < png.data.length; k += 4) if (png.data[k]! > 0) filled++;
    expect(filled).toBe(3);
  });
});

describe('UT-2042 buildTopView は 1 ノードでも読めなければ failed で、後のノードを読まず図を返さない', () => {
  it('UT-2042 途中の失敗', async () => {
    const read = vi.fn(async (name: string) => {
      if (name === 'r0') throw new Error('読めない');
      return [0, 0, 0];
    });
    expect(await buildTopView(source({ nodes: [node('r', 1), node('r0', 1), node('r1', 1)], readPositions: read }))).toEqual({ t: 'failed' });
    expect(read.mock.calls.map((c) => c[0])).toEqual(['r', 'r0']);
  });
});

describe('UT-2043 buildTopView は高さの範囲に点が無ければ empty を返す', () => {
  it('UT-2043 a・b', async () => {
    expect(await buildTopView(source({ nodes: [node('r', 1)], readPositions: async () => [0, 0, 5] }))).toEqual({ t: 'empty' });
    const read = vi.fn(async () => []);
    expect(await buildTopView(source({ nodes: [node('r', 0)], readPositions: read }))).toEqual({ t: 'empty' });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('UT-2044 buildTopView はノードの間で止める印を見て、止めるなら null を返し以後を読まない', () => {
  it('UT-2044 a・b', async () => {
    const read = vi.fn(async () => [0, 0, 0]);
    expect(await buildTopView(source({ nodes: [node('r', 1), node('r0', 1)], readPositions: read, stopping: () => true }))).toBeNull();
    expect(read).not.toHaveBeenCalled();
    let reads = 0;
    const second = vi.fn(async () => (reads++, [0, 0, 0]));
    expect(await buildTopView(source({ nodes: [node('r', 1), node('r0', 1)], readPositions: second, stopping: () => reads > 0 }))).toBeNull();
    expect(second.mock.calls.map((c: unknown[]) => c[0])).toEqual(['r']);
  });
});

describe('UT-2045 worker の入口は配線だけで、座標の計算とノードの読みの判定を持たない', () => {
  it('UT-2045 原文', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/reader/top-view-worker.ts'), 'utf8');
    expect(src).toContain('buildTopView(');
    for (const name of ['TopViewCanvas', 'scalePositions', 'pickTopViewNodes']) expect(src).not.toContain(name);
  });
});

describe('UT-W350 TopViewCanvas の枝: 幅 0 の範囲・確保の上限ちょうどの点数・1 点の下限 1 px・縦横どちらで上限に当たるか', () => {
  const sumAlpha = (img: TopViewImage): number => {
    let s = 0;
    for (let k = 3; k < img.rgba.length; k += 4) s += img.rgba[k]!;
    return s;
  };
  it('UT-W350 a〜d', () => {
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

/** 色付きの点(x, y, r, g, b)を床の高さ 0 の範囲に入れて図にする。 */
function colored(points: readonly (readonly [number, number, number, number, number])[], divisor = 1): TopViewImage {
  const canvas = new TopViewCanvas(points.length, 0, divisor);
  canvas.add(points.flatMap(([x, y]) => [x, y, 0]), points.flatMap(([, , r, g, b]) => [r, g, b]));
  return canvas.finish(2 / 3, 0)!;
}
const rgbaAt = (img: TopViewImage, rgba: Uint8Array, i: number, j: number): number[] => [...rgba.subarray((j * img.width + i) * 4, (j * img.width + i) * 4 + 4)];

describe('UT-2067 実物の色の RGB は画素に入った点の色の平均の四捨五入で、点の入った画素は不透明', () => {
  it('UT-2067 a. 平均と四捨五入', () => {
    const img = colored([[0, 0, 10, 20, 30], [0, 0, 11, 21, 33], [3, 0, 200, 100, 50]]);
    const c = img.colorRgba!;
    // (10+11)/2 = 10.5 → 11、(20+21)/2 = 20.5 → 21、(30+33)/2 = 31.5 → 32。
    expect(rgbaAt(img, c, 0, 0).slice(0, 3)).toEqual([11, 21, 32]);
    expect(rgbaAt(img, c, 2, 0).slice(0, 3)).toEqual([200, 100, 50]);
  });
  it('UT-2067 b. 点の入った画素の α が 255 で、空の画素は RGBA すべて 0', () => {
    const img = colored([[0, 0, 1, 2, 3], [0, 0, 1, 2, 3], [0, 0, 1, 2, 3], [3, 0, 4, 5, 6]]);
    const c = img.colorRgba!;
    expect(c.length).toBe(img.rgba.length);
    expect([rgbaAt(img, c, 0, 0)[3], rgbaAt(img, c, 2, 0)[3]]).toEqual([255, 255]);
    expect(rgbaAt(img, img.rgba, 2, 0)[3]).toBeLessThan(255);
    expect(rgbaAt(img, c, 1, 0)).toEqual([0, 0, 0, 0]);
    expect(rgbaAt(img, img.rgba, 1, 0)).toEqual([255, 255, 255, 0]);
  });
  it('UT-2067 c. 高さの範囲の外の点の色は平均に入らない', () => {
    const canvas = new TopViewCanvas(2, 0, 1);
    canvas.add([0, 0, 0, 0, 0, 50], [10, 10, 10, 250, 250, 250]);
    expect([...canvas.finish(1, 0)!.colorRgba!.subarray(0, 3)]).toEqual([10, 10, 10]);
  });
});

describe('UT-2068 色の 8 ビットへの直し方は点群表示と同じ(min(255, floor(元の値 ÷ 割る数)))', () => {
  it('UT-2068 割る数 256 と 1', () => {
    expect([...colored([[0, 0, 65535, 256, 255]], 256).colorRgba!.subarray(0, 3)]).toEqual([255, 1, 0]);
    expect([...colored([[0, 0, 300, 255, 7]], 1).colorRgba!.subarray(0, 3)]).toEqual([255, 255, 7]);
  });
});

describe('UT-2069 白黒の PNG は色の有無によらず、これまでとバイト単位で同じ', () => {
  const NODES = [node('r', 4)];
  const POS = [0, 0, 0, 3, 0, 0, 0, 3, 0, 3, 3, 0];
  const COLORS = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000];
  const sha = (png: Uint8Array): string => createHash('sha256').update(png).digest('hex');
  it('UT-2069 固定の入力の sha256 と、色ありとの一致', async () => {
    const gray = await buildTopView(source({ nodes: NODES, spacing: 2 / 3, readPositions: async () => POS }));
    const both = await buildTopView({ ...source({ nodes: NODES, spacing: 2 / 3, readPositions: async () => POS }), colorDivisor: 256, readNode: async () => ({ positions: POS, colors: COLORS }) });
    if (gray?.t !== 'done' || both?.t !== 'done') throw new Error('done でない');
    expect(sha(gray.png)).toBe('1737492c7bd660182e37f86a6c8d2f8c2b90565794a865491510020c254ef670');
    expect(sha(both.png)).toBe(sha(gray.png));
  });
});

describe('UT-2070 buildTopView は色があれば実物の色の PNG を添え、色の属性が無ければ colorPng は null', () => {
  it('UT-2070 a. 色あり: 2 枚の大きさが同じで、色は読んだノードの色', async () => {
    const read = vi.fn(async () => ({ positions: [0, 0, 0, 3, 0, 0], colors: [25600, 0, 0, 0, 25600, 0] }));
    const result = await buildTopView({ ...source({ nodes: [node('r', 2)], spacing: 2 / 3, readPositions: async () => [] }), colorDivisor: 256, readNode: read });
    if (result?.t !== 'done' || result.colorPng === null) throw new Error('色の図が無い');
    const [g, c] = [decode(result.png), decode(result.colorPng)];
    expect([c.width, c.height, c.channels, c.depth]).toEqual([g.width, g.height, 4, 8]);
    expect([...c.data.subarray(0, 3)]).toEqual([100, 0, 0]);
    expect([...c.data.subarray(c.data.length - 4, c.data.length - 1)]).toEqual([0, 100, 0]);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('UT-2070 b. 色の属性なし', async () => {
    const result = await buildTopView(source({ nodes: [node('r', 1)], readPositions: async () => [0, 0, 0] }));
    expect(result).toMatchObject({ t: 'done', colorPng: null });
  });
  it('UT-2070 c. TopViewCanvas の既定は色を溜めず、割る数があって色が渡らない点は 0 のまま', () => {
    const none = new TopViewCanvas(1, 0);
    none.add([0, 0, 0], [1, 2, 3]);
    expect(none.finish(1, 0)!.colorRgba).toBeNull();
    const missing = new TopViewCanvas(1, 0, 1);
    missing.add([0, 0, 0]);
    expect([...missing.finish(1, 0)!.colorRgba!.subarray(0, 3)]).toEqual([0, 0, 0]);
  });
});

describe('UT-2071 worker の入口は rgb の属性の有無で割る数を渡し、2 つの PNG の所有権を移す', () => {
  it('UT-2071 原文', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/reader/top-view-worker.ts'), 'utf8');
    expect(src).toMatch(/attributes\.some\(\(a\) => a\.name === 'rgb'\) \? extras\.colorDivisor : null/);
    expect(src).toContain('result.colorPng === null ? [result.png.buffer as ArrayBuffer] : [result.png.buffer as ArrayBuffer, result.colorPng.buffer as ArrayBuffer]');
  });
});
