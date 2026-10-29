// reader/occlusion.ts・ReaderService の markers(詳細設計 §4.21・機能設計 §4.12。test-unit/app-reader.yml の UT-458・UT-459・UT-W115・UT-W116・UT-W120・UT-W127)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NvrArchive, type DepthMap } from '@bundle-editor/core';
import { DepthLookup, isPointVisible } from '../../src/reader/occlusion.ts';
import { makeNvr } from '../../../core/test/synth/nvr.ts';
import { naiveEquirectDirection } from '../../../core/test/synth/mask.ts';
import { makeDepthScene, rotZ, DEPTH_TILE, type V3, type ViewerPanorama, type Q4 } from '../synth/viewer.ts';
import { openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await opened?.dispose();
  opened = null;
});

const DEG = Math.PI / 180;
const lonOf = (d: V3): number => Math.atan2(d[1], d[0]) / DEG;
const QZ90: Q4 = [Math.cos(45 * DEG), 0, 0, Math.sin(45 * DEG)];

async function markers(panoramas: ViewerPanorama[], key = '0/00000'): Promise<string[]> {
  opened = await openViewer({ siteModel: null, datasets: [{ folder: 'ds', panoramas }] });
  const result = await valueOf<string[]>(opened.reader.request('markers', { pano: key }, 'markers').response);
  await opened.dispose();
  opened = null;
  return result;
}

describe('UT-458 マーカーの隠れは 5 点のどれかで s が 0 か s ≥ d − 0.3 m なら見えるとし、siteQuaternion の逆回転で深度を引く', () => {
  it('UT-458 a 中心の d = 3 に対して 2,700・2,699・0・インデックスカラー', async () => {
    const results: string[][] = [];
    for (const [depth, indexed] of [[2700, false], [2699, false], [0, false], [2700, true]] as const) {
      results.push(
        await markers([
          { name: '00000', camHead: [0, 0, 3], footprint: [0, 0, 0], nvr: makeDepthScene({ format: 'equirect', depth: () => depth, indexed }) },
          { name: '00001', footprint: [0, 0, 0] },
        ]),
      );
    }
    expect(results).toEqual([['0/00001'], [], ['0/00001'], ['0/00001']]);
  });

  it('UT-458 b +90° と恒等', async () => {
    const scene = makeDepthScene({ format: 'equirect', depth: (d) => (Math.abs(lonOf(d)) <= 11.25 ? 100_000 : 500) });
    const run = (quaternion: Q4) =>
      markers([
        { name: '00000', camHead: [0, 0, 1.5], quaternion, footprint: [0, 0, 0], nvr: scene },
        { name: '00001', footprint: [0, 3, 0] },
      ]);
    expect(await run(QZ90)).toEqual(['0/00001']);
    expect(await run([1, 0, 0, 0])).toEqual([]);
  });

  it('UT-458 c 縁の 1 点だけが見える', async () => {
    // 候補 (0.3, 0, 0) の 5 点のうち (0.3, 0.25, 0) が当たる深度の画素だけ 100 m。
    const cam: V3 = [0, 0, 1.5];
    const target: V3 = [0.3 - cam[0], 0.25 - cam[1], 0 - cam[2]];
    const [tw, th] = DEPTH_TILE.equirect;
    const W = 8 * tw;
    const H = 4 * th;
    const pixelOf = (d: V3): [number, number] => {
      const lon = Math.atan2(d[1], d[0]) / DEG;
      const lat = Math.atan2(d[2], Math.hypot(d[0], d[1])) / DEG;
      return [Math.floor(((180 - lon) / 360) * W), Math.floor(((90 - lat) / 180) * H)];
    };
    const [tx, ty] = pixelOf(target);
    const scene = makeDepthScene({
      format: 'equirect',
      depth: (d) => {
        const [x, y] = pixelOf(d);
        return x === tx && y === ty ? 100_000 : 500;
      },
    });
    expect(naiveEquirectDirection(W, H, tx + 0.5, ty + 0.5)).toHaveLength(3);
    expect(
      await markers([
        { name: '00000', camHead: cam, footprint: [0, 0, 0], nvr: scene },
        { name: '00001', footprint: [0.3, 0, 0] },
      ]),
    ).toEqual(['0/00001']);
  });
});

describe('UT-458 d 点が cam_head と同じ位置なら深度を引かずに見えているとする', () => {
  it('UT-458 d d = 0 と d > 0', () => {
    const asked: number[][] = [];
    const lookup: Pick<DepthLookup, 'depthAt'> = { depthAt: (d) => (asked.push([...d]), 0.5) };
    const at = (p: V3) => isPointVisible([1, 2, 3], [1, 0, 0, 0], p, lookup as DepthLookup);
    expect([at([1, 2, 3]), at([1, 2, 4]), at([1, 2, 3.75])]).toEqual([true, false, true]);
    expect(asked).toEqual([[0, 0, 1], [0, 0, 0.75]]);
  });
});

describe('UT-459 今の地点の深度が復号できなければ、markers を失敗にせず候補を全部返す', () => {
  it('UT-459 深度のエントリが png として読めない', async () => {
    const broken = makeDepthScene({ format: 'equirect', depth: () => 500, depthEntry: () => Buffer.from('not a png') });
    expect(
      await markers([
        { name: '00000', camHead: [0, 0, 1.5], quaternion: QZ90, footprint: [0, 0, 0], nvr: broken },
        { name: '00001', footprint: [0, 3, 0] },
        { name: '00002', footprint: [3, 0, 0] },
      ]),
    ).toEqual(['0/00001', '0/00002']);
  });
});

describe('UT-W115 深度タイルは 5 点が当たったものだけを復号し、今の地点の分だけ控える', () => {
  it('UT-W115 P・P・P2・P', async () => {
    const scene = makeDepthScene({ format: 'equirect', depth: (d) => (Math.abs(lonOf(d)) <= 11.25 ? 100_000 : 500) });
    opened = await openViewer({
      siteModel: null,
      datasets: [
        {
          folder: 'ds',
          panoramas: [
            { name: '00000', camHead: [0, 0, 1.5], quaternion: QZ90, footprint: [0, 0, 0], nvr: scene },
            { name: '00001', footprint: [0, 3, 0] },
            { name: '00002', camHead: [0, 6, 1.5], quaternion: QZ90, footprint: [0, 6, 0], nvr: scene },
          ],
        },
      ],
    });
    const spy = vi.spyOn(NvrArchive.prototype, 'decodeDepth');
    const ask = (key: string) => valueOf<string[]>(opened!.reader.request('markers', { pano: key }, 'markers').response);
    const calls = (): number[] => spy.mock.calls.map((c) => c[0] as number);
    await ask('0/00000');
    const first = new Set(calls());
    // 候補(00001 と 00002。どれも経度 ±180° の継ぎ目に掛からない位置)の 5 点の方向から当たる深度タイルを式で求める(局所座標 = 逆回転)。
    const expected = new Set<number>();
    for (const fp of [[0, 3, 0], [0, 6, 0]] as V3[]) {
      for (const p of [fp, [fp[0] + 0.25, fp[1], fp[2]], [fp[0] - 0.25, fp[1], fp[2]], [fp[0], fp[1] + 0.25, fp[2]], [fp[0], fp[1] - 0.25, fp[2]]] as V3[]) {
        const v: V3 = [p[0], p[1], p[2] - 1.5];
        const local: V3 = [v[1], -v[0], v[2]];
        const lon = Math.atan2(local[1], local[0]) / DEG;
        const lat = Math.atan2(local[2], Math.hypot(local[0], local[1])) / DEG;
        const x = Math.min(63, Math.floor(((180 - lon) / 360) * 64));
        const y = Math.min(31, Math.floor(((90 - lat) / 180) * 32));
        expected.add(128 + Math.floor(y / 8) * 8 + Math.floor(x / 8));
      }
    }
    expect(first).toEqual(expected);
    const n1 = calls().length;
    await ask('0/00000');
    expect(calls().length).toBe(n1);
    await ask('0/00002');
    const n3 = calls().length;
    expect(n3).toBeGreaterThan(n1);
    await ask('0/00000');
    expect(calls().length).toBeGreaterThan(n3);
  });
});

describe('UT-W116 深度の画素の位置は端で範囲に丸める(真下・真上・経度 ±180°)', () => {
  it('UT-W116 a のみ候補が入る', async () => {
    const [, th] = DEPTH_TILE.equirect;
    const H = 4 * th;
    const scene = makeDepthScene({
      format: 'equirect',
      depth: (d) => {
        const lat = Math.atan2(d[2], Math.hypot(d[0], d[1])) / DEG;
        const y = Math.floor(((90 - lat) / 180) * H);
        return y === H - 1 ? 100_000 : 500;
      },
    });
    const hits: string[] = [];
    for (const [label, fp] of [['a', [0, 0, 1.5]], ['b', [0, 0, 4.5]], ['c', [-2, 0, 3]]] as [string, V3][]) {
      const result = await markers([
        { name: '00000', camHead: [0, 0, 3], footprint: [0, 0, 3], nvr: scene },
        { name: '00001', footprint: fp },
      ]);
      if (result.includes('0/00001')) hits.push(label);
    }
    expect(hits).toEqual(['a']);
  });
});

void rotZ;
void makeNvr;

describe('UT-W120 DepthLookup はキューブの深度も引き、タイルの大きさで区画が変われば引き直し、2 回で打ち切る', () => {
  /** decodeDepth だけを持つ偽の nvr。番号 k ごとの大きさで、画素はどれも k × 1000(= k m)。 */
  const fakeArchive = (sizes: Readonly<Record<number, readonly [number, number]>>, fallback: readonly [number, number]) => {
    const calls: number[] = [];
    const fake: Pick<NvrArchive, 'decodeDepth'> = {
      decodeDepth: (k: number): DepthMap => {
        calls.push(k);
        const [width, height] = sizes[k] ?? fallback;
        return { width, height, values: new Uint32Array(width * height).fill(k * 1000) };
      },
    };
    return { archive: fake as unknown as NvrArchive, calls };
  };

  it('UT-W120 a キューブの面の大きさがそろったタイル(8 × 4)', () => {
    const { archive, calls } = fakeArchive({}, [8, 4]);
    const lookup = new DepthLookup('cubemap', archive);
    expect([lookup.depthAt([1, 0, 0]), lookup.depthAt([0, 0, 1]), lookup.depthAt([1, 0, 0])]).toEqual([197, 229, 197]);
    expect(calls).toEqual([197, 229]);
  });

  it('UT-W120 b 大きさの合わないタイル(8 × 8)で区画が 5 → 3 に変われば 3 のタイルを引く', () => {
    const { archive, calls } = fakeArchive({}, [8, 8]);
    expect(new DepthLookup('cubemap', archive).depthAt([1, 0, 0])).toBe(195);
    expect(calls).toEqual([197, 195]);
  });

  it('UT-W120 c 2 回目も区画が変われば (5 → 3 → 7) そこで打ち切って 7 のタイルを引く', () => {
    const run = (last: readonly [number, number]) => {
      const { archive, calls } = fakeArchive({ 197: [8, 8], 195: [16, 2], 199: last }, [8, 4]);
      return { depth: new DepthLookup('cubemap', archive).depthAt([1, 0, 0]), calls };
    };
    expect(run([4, 4])).toEqual({ depth: 199, calls: [197, 195, 199] });
    expect(run([1, 1])).toEqual({ depth: 199, calls: [197, 195, 199] });
  });
});

describe('UT-W127 DepthLookup は区画が 2 回変わっても、最後に替えたタイルの大きさで画素の位置を求め直す', () => {
  it('UT-W127 5 → 3 → 7 で 7 のタイルが 2 × 2', () => {
    // 番号 k のタイルの画素 i は k × 1000 + i(= 位置で値が変わる)。
    const calls: number[] = [];
    const sizes: Readonly<Record<number, readonly [number, number]>> = { 197: [8, 8], 195: [16, 2], 199: [2, 2] };
    const fake: Pick<NvrArchive, 'decodeDepth'> = {
      decodeDepth: (k: number): DepthMap => {
        calls.push(k);
        const [width, height] = sizes[k] ?? [8, 4];
        return { width, height, values: Uint32Array.from({ length: width * height }, (_, i) => k * 1000 + i) };
      },
    };
    const depth = new DepthLookup('cubemap', fake as unknown as NvrArchive).depthAt([1, 0, 0]);
    expect(calls).toEqual([197, 195, 199]);
    // 2 × 2 で求めた (1, 0, 0) の画素は (0, 0)(16 × 2 の大きさで求めた (0, 1) を使うと 199.002 m になる)。
    expect(depth).toBe(199);
  });
});
