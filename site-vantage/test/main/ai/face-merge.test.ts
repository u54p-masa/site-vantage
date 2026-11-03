// 面の物の正距円筒への戻しと結合(詳細設計 §15.6.5、機能設計 §14.8。単体試験仕様 test-unit/ai-label-pano.yml の UT-1711〜UT-1718・UT-W936)。
// 結びの試験は、戻した後の物(正距円筒の行の区間)を試験の中で直接作って渡す。前(+x)と右(−y)の共通の足跡は赤道の近くの x ≈ 2,446〜2,673。
import { describe, expect, it, vi } from 'vitest';
import {
  backProject,
  commonIou,
  countMerged,
  faceFootprints,
  intersectRuns,
  linked,
  MERGE_PAIRS,
  mergeFaces,
  mergeObjects,
  runsLength,
  scanRange,
  type MergeObject,
} from '../../../src/main/ai/face-merge.ts';
import { addRun, countBits, createBitGrid, getBit, type BitGrid } from '../../../src/shared/bit-grid.ts';
import { FACE, wideFacePosition } from '../../../src/shared/pano-geometry.ts';

// 画素ごとの走査(4,096 × 2,048)はカバレッジの計装の下で 10 倍ほど遅くなるので、このファイルの試験の時間の上限を延ばす。
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const W = 4096;
const H = 2048;
const S = 1008;

/** 行 y0〜y1(含む)・列 [x0, x1) の矩形の物(x1 が W を超えれば輪で 0 から続ける)。 */
function rect(face: number, cut: boolean, x0: number, x1: number, y0: number, y1: number): MergeObject {
  const rows = new Map<number, number[]>();
  for (let y = y0; y <= y1; y++) rows.set(y, x1 <= W ? [x0, x1] : [0, x1 - W, x0, W]);
  return { face, cut, rows };
}

/** 面のマスク(a 0〜a1・b 0〜b1 を含む矩形)。 */
function faceMask(a0: number, a1: number, b0: number, b1: number): BitGrid {
  const g = createBitGrid(S, S);
  for (let b = b0; b <= b1; b++) addRun(g, b, a0, a1 + 1);
  return g;
}

const pairIndex = (f: number, g: number): number => MERGE_PAIRS.findIndex(([a, b]) => a === Math.min(f, g) && b === Math.max(f, g));

describe('UT-1711 面の足跡は 6 面で正距円筒の全部を覆う', () => {
  it('UT-1711 全画素が 1 面以上に属し、向かい合う 3 組は交わらず、2 回目は求め直さない', () => {
    const fp = faceFootprints();
    for (let y = 0; y < H; y++) {
      const count = new Uint8Array(W);
      for (let f = 0; f < 6; f++) {
        const runs = fp.faces[f]![y]!;
        for (let i = 0; i < runs.length; i += 2) for (let x = runs[i]!; x < runs[i + 1]!; x++) count[x]!++;
      }
      expect(count.every((c) => c >= 1)).toBe(true);
      for (const [f, g] of [
        [0, 1],
        [2, 3],
        [4, 5],
      ] as const) {
        expect(intersectRuns(fp.faces[f]![y]!, fp.faces[g]![y]!)).toEqual([]);
      }
    }
    expect(faceFootprints()).toBe(fp);
  });
});

describe('UT-1712 面の物を正距円筒へ戻す', () => {
  it('UT-1712 前の面の中心の 100 × 100 の正方形', () => {
    const merged = mergeFaces([{ face: FACE.front, masks: [faceMask(454, 553, 454, 553).bits] }])!;
    expect(merged.objects).toBe(1);
    // 期待: 全画素の中心の方向を試験の中の式で作り、wideFacePosition で前の面の正方形に落ちるもの。
    let expected = 0;
    let mismatch = 0;
    const deg = Math.PI / 180;
    for (let y = 0; y < H; y++) {
      const lat = (90 - ((y + 0.5) / H) * 180) * deg;
      for (let x = 0; x < W; x++) {
        const lon = (180 - ((x + 0.5) / W) * 360) * deg;
        const p = wideFacePosition(S, FACE.front, [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]);
        const inside = p !== null && Math.floor(p[0]) >= 454 && Math.floor(p[0]) <= 553 && Math.floor(p[1]) >= 454 && Math.floor(p[1]) <= 553;
        if (inside) expected++;
        if (inside !== getBit(merged.union, x, y)) mismatch++;
      }
    }
    expect(expected).toBeGreaterThan(1000);
    expect(mismatch).toBe(0);
    expect(countBits(merged.union)).toBe(expected);
  });
});

describe('UT-1713 縁で切れた物は面の縁から 2 px 以内に画素を持つ物', () => {
  it('UT-1713 最も外側の画素が a = 1・1,006・b = 1 は切れ、a = 2・1,005・b = 2 は切れない', () => {
    const cut = (mask: BitGrid): boolean | undefined => backProject(FACE.front, mask)?.cut;
    expect(cut(faceMask(1, 20, 500, 520))).toBe(true);
    expect(cut(faceMask(2, 20, 500, 520))).toBe(false);
    expect(cut(faceMask(980, 1006, 500, 520))).toBe(true);
    expect(cut(faceMask(980, 1005, 500, 520))).toBe(false);
    expect(cut(faceMask(500, 520, 1, 20))).toBe(true);
    expect(cut(faceMask(500, 520, 2, 20))).toBe(false);
  });
});

describe('UT-1714 重なりの結びは共通の足跡の中の IoU 0.3 以上', () => {
  const common = faceFootprints().common[pairIndex(FACE.front, FACE.right)]!;

  it('UT-1714 前提: 行 1,000〜1,009 の x 2,500〜2,600 は前と右の共通の足跡の中、x 2,300〜2,350 は外', () => {
    for (let y = 1000; y <= 1009; y++) {
      expect(runsLength(intersectRuns(common[y]!, [2500, 2600]))).toBe(100);
      expect(intersectRuns(common[y]!, [2300, 2350])).toEqual([]);
    }
  });

  it('UT-1714 a. IoU 0.30 は 1、b. 0.29 は 2、c. 共通の外だけで交わるものは 2', () => {
    const a = rect(FACE.front, false, 2500, 2565, 1000, 1009);
    const b30 = rect(FACE.right, false, 2535, 2600, 1000, 1009);
    expect(commonIou(a, b30, common)).toBeCloseTo(0.3, 12);
    expect(countMerged([a, b30])).toBe(1);
    const a29 = rect(FACE.front, false, 2500, 2564, 1000, 1009);
    expect(commonIou(a29, b30, common)).toBeCloseTo(0.29, 12);
    expect(countMerged([a29, b30])).toBe(2);
    const c1 = rect(FACE.front, false, 2300, 2350, 1000, 1009);
    const c2 = rect(FACE.right, false, 2320, 2370, 1000, 1009);
    expect(commonIou(c1, c2, common)).toBeNull();
    expect(countMerged([c1, c2])).toBe(2);
  });
});

describe('UT-1715 接触の結びは縁で切れた物が 2 px 以内で接するとき', () => {
  it('UT-1715 a. 2 px で一方が切れた物は 1、b. 3 px は 2、c. 2 px でどちらも切れていないは 2', () => {
    const a = rect(FACE.front, true, 2500, 2510, 1000, 1009);
    expect(countMerged([a, rect(FACE.right, false, 2511, 2520, 1000, 1009)])).toBe(1);
    expect(countMerged([a, rect(FACE.right, false, 2512, 2520, 1000, 1009)])).toBe(2);
    expect(countMerged([rect(FACE.front, false, 2500, 2510, 1000, 1009), rect(FACE.right, false, 2511, 2520, 1000, 1009)])).toBe(2);
    // 縦の 2 px(行 1,011 は 1,009 から 2)。
    expect(countMerged([a, rect(FACE.right, false, 2500, 2510, 1011, 1015)])).toBe(1);
    expect(countMerged([a, rect(FACE.right, false, 2500, 2510, 1012, 1015)])).toBe(2);
  });

  it('UT-1715 d. 経度の継ぎ目をまたいで x = 4,094 と x = 0 は 1', () => {
    expect(countMerged([rect(FACE.back, true, 4094, 4095, 900, 905), rect(FACE.left, false, 0, 1, 900, 905)])).toBe(1);
    expect(countMerged([rect(FACE.back, true, 4093, 4094, 900, 905), rect(FACE.left, false, 0, 1, 900, 905)])).toBe(2);
  });

  it('UT-1715 e. 上端をまたいで接する(行 −1 は経度の反対側の行 0)は 1', () => {
    expect(countMerged([rect(FACE.up, true, 100, 101, 0, 0), rect(FACE.front, false, 2148, 2149, 0, 0)])).toBe(1);
    // (2,148, 1) は極の向こうの (100, −2) で 2 px、(2,148, 2) は (100, −3) で 3 px。
    expect(countMerged([rect(FACE.up, true, 100, 101, 0, 0), rect(FACE.front, false, 2148, 2149, 1, 1)])).toBe(1);
    expect(countMerged([rect(FACE.up, true, 100, 101, 0, 0), rect(FACE.front, false, 2148, 2149, 2, 2)])).toBe(2);
    expect(countMerged([rect(FACE.up, true, 100, 101, 0, 0), rect(FACE.front, false, 2152, 2153, 0, 0)])).toBe(2);
  });
});

describe('UT-1716 結ぶ対は隣り合う 12 組で、結びは推移的にたどる', () => {
  it('UT-1716 a. 前の A と右の B が重なり、右の B と後の C が接すると 1', () => {
    const a = rect(FACE.front, false, 2500, 2600, 1000, 1009);
    const b = rect(FACE.right, true, 2500, 2600, 1000, 1009);
    const c = rect(FACE.back, false, 2601, 2610, 1000, 1009);
    expect(countMerged([a, b, c])).toBe(1);
    // 対照: A と C は直に結ばない(前と後は対に無い)。
    expect(countMerged([a, c])).toBe(2);
  });

  it('UT-1716 b. 結ぶ対の一覧は 12 組で、前と後・左と右・上と下を含まない', () => {
    expect(MERGE_PAIRS).toHaveLength(12);
    for (const [f, g] of [
      [0, 1],
      [2, 3],
      [4, 5],
    ]) {
      expect(MERGE_PAIRS.some(([a, b]) => a === f && b === g)).toBe(false);
    }
  });
});

describe('UT-1717 和の格子は結びに関わらず同じで、結びは物の数にだけ効く', () => {
  it('UT-1717 a. IoU 0.8 の組は 1、b. IoU 0.2 は 2、片方の面だけは 1 で、和は物の画素の和', () => {
    const common = faceFootprints().common[pairIndex(FACE.front, FACE.right)]!;
    const a = rect(FACE.front, false, 2500, 2600, 1000, 1009);
    const b8 = rect(FACE.right, false, 2510, 2610, 1000, 1009);
    const b2 = rect(FACE.right, false, 2567, 2667, 1000, 1009);
    expect(commonIou(a, b8, common)).toBeGreaterThanOrEqual(0.8);
    expect(commonIou(a, b2, common)).toBeCloseTo(0.2, 2);
    const m8 = mergeObjects([a, b8]);
    const m2 = mergeObjects([a, b2]);
    const one = mergeObjects([a]);
    expect([m8.objects, m2.objects, one.objects]).toEqual([1, 2, 1]);
    expect([countBits(m8.union), countBits(m2.union), countBits(one.union)]).toEqual([1100, 1670, 1000]);
    for (let y = 999; y <= 1010; y++) {
      for (let x = 2490; x < 2680; x++) {
        const inA = y >= 1000 && y <= 1009 && x >= 2500 && x < 2600;
        expect(getBit(m2.union, x, y)).toBe(inA || (y >= 1000 && y <= 1009 && x >= 2567 && x < 2667));
      }
    }
  });
});

describe('UT-1718 縁の格子は和の境から 2 px 以内の画素', () => {
  it('UT-1718 x 1,000〜1,099・y 500〜599 の矩形は内外とも 2 px が立ち、3 px は立たない', () => {
    const { edge } = mergeObjects([rect(FACE.front, false, 1000, 1100, 500, 599)]);
    const row = 550;
    expect([997, 998, 999, 1000, 1001, 1002].map((x) => getBit(edge, x, row))).toEqual([false, true, true, true, true, false]);
    expect([1097, 1098, 1099, 1100, 1101, 1102].map((x) => getBit(edge, x, row))).toEqual([false, true, true, true, true, false]);
    expect([497, 498, 501, 502, 597, 598, 601, 602].map((y) => getBit(edge, 1050, y))).toEqual([false, true, true, false, false, true, true, false]);
    expect(edge.bits.byteLength).toBe(1_048_576);
  });

  it('UT-1718 x 4,094〜4,095 と 0〜1 にまたがる矩形は x = 2 と x = 4,093 が立つ', () => {
    const { edge } = mergeObjects([rect(FACE.back, false, 4094, 4098, 500, 599)]);
    const row = 550;
    expect([4091, 4092, 4093, 0, 1, 2, 3, 4].map((x) => getBit(edge, x, row))).toEqual([false, true, true, true, true, true, true, false]);
  });

  it('UT-1718 補 上端の矩形の縁は極の向こう(経度の反対側の行 0・1)にも立つ', () => {
    const { edge } = mergeObjects([rect(FACE.up, false, 100, 110, 0, 5)]);
    expect([getBit(edge, 2150, 0), getBit(edge, 2150, 1), getBit(edge, 2150, 2)]).toEqual([true, true, false]);
  });
});

describe('UT-W936 face-merge の走査と結びの分岐', () => {
  it('UT-W936 物 0 個の面・空のマスク・長さの合わないマスク・範囲外の面', () => {
    const none = mergeFaces([{ face: FACE.front, masks: [] }])!;
    expect([none.objects, countBits(none.union), countBits(none.edge)]).toEqual([0, 0, 0]);
    expect(mergeFaces([{ face: FACE.front, masks: [new Uint8Array(127_008)] }])?.objects).toBe(0);
    expect(backProject(FACE.front, createBitGrid(S, S))).toBeNull();
    expect(mergeFaces([{ face: FACE.front, masks: [new Uint8Array(100)] }])).toBeNull();
    expect(mergeFaces([{ face: 6, masks: [] }])).toBeNull();
  });

  it('UT-W936 極を含む外接矩形は経度の全周を走査し、極の行まで戻す', () => {
    expect(scanRange(FACE.up, 400, 400, 600, 600)).toMatchObject({ y0: 0, xs: [0, W] });
    expect(scanRange(FACE.down, 400, 400, 600, 600)).toMatchObject({ y1: H - 1, xs: [0, W] });
    const up = backProject(FACE.up, faceMask(400, 600, 400, 600))!;
    expect(up.rows.get(0)).toEqual([0, W]);
    // 極の近く(緯度 80° を超える)を通る矩形も全周。
    expect(scanRange(FACE.up, 470, 470, 500, 500).xs).toEqual([0, W]);
    expect(scanRange(FACE.up, 470, 470, 500, 500).y0).toBeGreaterThan(0);
    // 極を含まない矩形は経度の一部で、後の面の中心をまたぐものは継ぎ目で 2 つに分かれる。
    expect(scanRange(FACE.front, 454, 454, 553, 553).xs).toHaveLength(2);
    expect(scanRange(FACE.back, 454, 454, 553, 553).xs).toHaveLength(4);
  });

  it('UT-W936 全画素が立つマスクは縁で切れた物で、面の足跡の全部になる', () => {
    const full = backProject(FACE.left, faceMask(0, S - 1, 0, S - 1))!;
    expect(full.cut).toBe(true);
    const fp = faceFootprints().faces[FACE.left]!;
    let n = 0;
    for (const runs of full.rows.values()) n += runsLength(runs);
    expect(n).toBe(fp.reduce((s, r) => s + runsLength(r), 0));
  });

  it('UT-W936 同じ対の重なりと接触が共に成り立つ物は結び、どちらも成り立たなければ結ばない', () => {
    const common = faceFootprints().common[pairIndex(FACE.front, FACE.right)]!;
    const a = rect(FACE.front, true, 2500, 2600, 1000, 1009);
    expect(linked(a, rect(FACE.right, true, 2500, 2600, 1000, 1009), common)).toBe(true);
    expect(linked(a, rect(FACE.right, true, 2620, 2630, 1000, 1009), common)).toBe(false);
    expect(countMerged([])).toBe(0);
  });
});
