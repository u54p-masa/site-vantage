// 面の物の正距円筒への戻しと結合(詳細設計 §15.6.5・§16.5.5・§16.5.6、機能設計 §14.8・§15.4。単体試験仕様 test-unit/ai-label-pano.yml の UT-1711〜UT-1719・UT-W936、
// test-unit/plate-geometry.yml の UT-1837・UT-1838)。
// 結びの試験は、戻した後の物(正距円筒の行の区間)を試験の中で直接作って渡す。前(+x)と右(−y)の共通の足跡は赤道の近くの x ≈ 2,446〜2,673。
import { describe, expect, it, vi } from 'vitest';
import {
  angularBoxOf,
  backProject,
  backProjectWith,
  commonIou,
  downsampleRows,
  FINE_GEOMETRY,
  fineFootprints,
  mergePlates,
  toExtentRle,
  WIDE_GEOMETRY,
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
import { FACE, FINE_FACE_AXES, fineFaceContains, fineFaceDirection, wideFaceDirection, wideFacePosition, type Vec3 } from '../../../src/shared/pano-geometry.ts';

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

// ---- UT-1719 見かけの直径 16° の円の保証の範囲 ----

const DEG = Math.PI / 180;
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a: Vec3): Vec3 => {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** 中心 c・見かけの直径 diameterDeg の円の輪郭の方向(stepDeg おき)。 */
function circleOutline(c: Vec3, diameterDeg: number, stepDeg: number): Vec3[] {
  const e1 = unit3(Math.abs(c[2]) < 0.9 ? cross3([0, 0, 1], c) : cross3([1, 0, 0], c));
  const e2 = cross3(c, e1);
  const r = (diameterDeg / 2) * DEG;
  const out: Vec3[] = [];
  for (let s = 0; s < 360; s += stepDeg) {
    const p = s * DEG;
    out.push([0, 1, 2].map((i) => Math.cos(r) * (c[i] as number) + Math.sin(r) * (Math.cos(p) * (e1[i] as number) + Math.sin(p) * (e2[i] as number))) as unknown as Vec3);
  }
  return out;
}

describe('UT-1719 見かけの直径 16° の円はどこに写っても、いずれかの面の縁から離れて収まる', () => {
  it('UT-1719 中心を経度・緯度 5° おき(極・継ぎ目・面の境を含む)に置いた直径 16° の円の輪郭が、2 ≦ a, b < 1,006 に全部入る面が 1 つ以上ある', () => {
    let centers = 0;
    const misses: string[] = [];
    for (let lat = -90; lat <= 90; lat += 5) {
      for (let lon = -180; lon < 180; lon += 5) {
        const c: Vec3 = [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
        const outline = circleOutline(c, 16, 1);
        const fits = [0, 1, 2, 3, 4, 5].some((f) =>
          outline.every((d) => {
            const p = wideFacePosition(S, f, d);
            return p !== null && p[0] >= 2 && p[0] < 1006 && p[1] >= 2 && p[1] < 1006;
          }),
        );
        if (!fits) misses.push(`${lon},${lat}`);
        centers++;
      }
    }
    // 経度 72 × 緯度 37 の中心(継ぎ目 ±180°、面の境 ±45°・±135°、極 ±90° を含む)。
    expect(centers).toBe(72 * 37);
    expect(misses).toEqual([]);
  });
});

// ---- プレート(§16.5.5・§16.5.6) ----

/** 面 k(細かく探す面か 6 面)の上の、方向 target から角 radiusDeg 以内の画素のマスク。 */
function discMask(fine: boolean, k: number, target: Vec3, radiusDeg: number): Uint8Array {
  const g = createBitGrid(S, S);
  const cosR = Math.cos(radiusDeg * DEG);
  for (let b = 0; b < S; b++) {
    let start = -1;
    for (let a = 0; a <= S; a++) {
      let on = false;
      if (a < S) {
        const d = fine ? fineFaceDirection(S, k, a + 0.5, b + 0.5) : wideFaceDirection(S, k, a + 0.5, b + 0.5);
        on = d[0] * target[0] + d[1] * target[1] + d[2] * target[2] >= cosR;
      }
      if (on && start < 0) start = a;
      else if (!on && start >= 0) {
        addRun(g, b, start, a);
        start = -1;
      }
    }
  }
  return g.bits;
}

describe('UT-1837 24 面の結ぶ組は足跡の交わりで決まり、面をまたぐ同じグループの写りを 1 つにまとめる', () => {
  it('UT-1837 a. 4 面の境の点(前の面の中心)にかかる 1 枚のプレートは写り 1 つで、候補は room-sign の 0.9 の 1 つ', () => {
    const F: Vec3 = [1, 0, 0];
    const faces = [0, 1, 2, 3].map((k, i) => ({ face: k, plates: [{ mask: discMask(true, k, F, 3), candidates: [{ groupId: 'room-sign', score: 0.6 + 0.1 * i }] }] }));
    const sightings = mergePlates(faces, true);
    expect(sightings).toHaveLength(1);
    const [s0] = sightings!;
    expect(s0!.candidates.map((c) => [c.groupId, Number(c.score.toFixed(9))])).toEqual([['room-sign', 0.9]]);
    expect(s0!.edgeCut).toBe(false);
    // 経度 0° は x = 2,048、赤道は y = 1,024。直径 6° は 4,096 の基準で約 68 px。
    const box = s0!.angularBox;
    expect(Math.abs((box.x0 + box.x1 + 1) / 2 - 2048)).toBeLessThanOrEqual(1);
    expect(Math.abs((box.y0 + box.y1 + 1) / 2 - 1024)).toBeLessThanOrEqual(1);
    expect(box.x1 - box.x0 + 1).toBeGreaterThanOrEqual(66);
    expect(box.x1 - box.x0 + 1).toBeLessThanOrEqual(70);
  });

  it('UT-1837 b. 隣の面で接する別のグループ(room-sign と equipment-nameplate)のマスクは 2 つの写りのまま', () => {
    // 面 0 と 1 の重なりの中(前の面の中心の近く)の同じ範囲。グループが同じなら 1 つにまとまる(対照)。
    const target: Vec3 = unit3([1, 0, 0.05]);
    const pair = (g0: string, g1: string): string[][] | undefined =>
      mergePlates(
        [
          { face: 0, plates: [{ mask: discMask(true, 0, target, 2), candidates: [{ groupId: g0, score: 0.8 }] }] },
          { face: 1, plates: [{ mask: discMask(true, 1, target, 2), candidates: [{ groupId: g1, score: 0.7 }] }] },
        ],
        true,
      )?.map((s) => s.candidates.map((c) => c.groupId));
    expect(pair('room-sign', 'equipment-nameplate')).toEqual([['room-sign'], ['equipment-nameplate']]);
    expect(pair('room-sign', 'room-sign')).toEqual([['room-sign']]);
  });

  it('UT-1837 c. 視野の重ならない 2 面の組は結ぶ組に無く、結ぶ組の数は足跡の交わりの数と一致する', () => {
    const fp = fineFootprints();
    expect(fineFootprints()).toBe(fp);
    // 前の左上(k = 0)と後ろの面(k = 4〜7)は向かい合い、交わらない。
    for (let g = 4; g < 8; g++) expect(fp.pairs.some(([a, b]) => a === 0 && b === g)).toBe(false);
    // 足跡の交わり(共通の画素が 1 つ以上)を、組ごとの数え上げで求め直す。
    let intersecting = 0;
    const seen: string[] = [];
    for (let f = 0; f < 24; f++) {
      for (let g = f + 1; g < 24; g++) {
        let n = 0;
        for (let y = 0; y < H && n === 0; y++) n += runsLength(intersectRuns(fp.faces[f]![y]!, fp.faces[g]![y]!));
        if (n > 0) {
          intersecting++;
          seen.push(`${f},${g}`);
        }
      }
    }
    expect(fp.pairs.length).toBe(intersecting);
    expect(fp.pairs.map(([a, b]) => `${a},${b}`)).toEqual(seen);
    // 同じキューブの面の 4 つは互いに交わる。
    for (const [a, b] of [
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
    ]) {
      expect(seen).toContain(`${a},${b}`);
    }
    // 足跡は面の判定と一致する(行を間引いて全部の列を調べる)。
    const t = Math.PI / 180;
    for (let y = 3; y < H; y += 97) {
      const lat = (90 - ((y + 0.5) / H) * 180) * t;
      for (let x = 0; x < W; x += 3) {
        const lon = (180 - ((x + 0.5) / W) * 360) * t;
        const d: Vec3 = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
        for (let k = 0; k < 24; k += 5) {
          const runs = fp.faces[k]![y]!;
          let inRuns = false;
          for (let i = 0; i < runs.length; i += 2) if (x >= runs[i]! && x < runs[i + 1]!) inRuns = true;
          expect(inRuns).toBe(fineFaceContains(k, d[0], d[1], d[2]));
        }
      }
    }
  });

  it('UT-1837 補 6 面でも同じグループの候補を持つ物どうしだけを結び、全部が縁で切れた物は edgeCut', () => {
    // 前と右の境(経度 −45°)の物。両方の面に収まる。
    const target: Vec3 = unit3([1, -1, 0]);
    const sightings = mergePlates(
      [
        { face: FACE.front, plates: [{ mask: discMask(false, FACE.front, target, 3), candidates: [{ groupId: 'room-sign', score: 0.5 }] }] },
        { face: FACE.right, plates: [{ mask: discMask(false, FACE.right, target, 3), candidates: [{ groupId: 'room-sign', score: 0.7 }, { groupId: 'pipe-label', score: 0.2 }] }] },
      ],
      false,
    );
    expect(sightings).toHaveLength(1);
    expect(sightings![0]!.candidates).toEqual([
      { groupId: 'room-sign', score: 0.7 },
      { groupId: 'pipe-label', score: 0.2 },
    ]);
    // 面の縁にかかるマスク(a 0〜9)だけの物は edgeCut。
    const edge = createBitGrid(S, S);
    for (let b = 500; b < 510; b++) addRun(edge, b, 0, 10);
    const cut = mergePlates([{ face: FACE.front, plates: [{ mask: edge.bits, candidates: [{ groupId: 'room-sign', score: 0.5 }] }] }], false);
    expect(cut?.map((s) => s.edgeCut)).toEqual([true]);
  });

  it('UT-1837 補 面の番号・マスクの長さ・候補の形が合わなければ null、空のマスクは写りにしない', () => {
    const ok = { mask: createBitGrid(S, S).bits, candidates: [{ groupId: 'room-sign', score: 0.5 }] };
    expect(mergePlates([{ face: 6, plates: [ok] }], false)).toBeNull();
    expect(mergePlates([{ face: 24, plates: [ok] }], true)).toBeNull();
    expect(mergePlates([{ face: 0, plates: [{ ...ok, mask: new Uint8Array(3) }] }], false)).toBeNull();
    expect(mergePlates([{ face: 0, plates: [{ ...ok, candidates: [{ groupId: 'room-sign', score: 2 }] }] }], false)).toBeNull();
    expect(mergePlates([{ face: 0, plates: [{ ...ok, candidates: [{ groupId: 1, score: 0.5 }] }] }] as never, false)).toBeNull();
    expect(mergePlates([{ face: 0, plates: [{ ...ok, mask: [1] }] }] as never, false)).toBeNull();
    expect(mergePlates([null] as never, false)).toBeNull();
    expect(mergePlates([{ face: 0, plates: [null] }] as never, false)).toBeNull();
    expect(mergePlates([{ face: 0, plates: [ok] }], false)).toEqual([]);
    expect(mergePlates([{ face: 23, plates: [ok] }], true)).toEqual([]);
  });
});

describe('UT-1838 細かく探すときの写りの範囲は 4,096 の基準へ 2 × 2 のどれかが立てば立つ形で縮める', () => {
  it('UT-1838 a. 2 × 2 の 1 画素だけが立てば 4,096 の 1 画素が立つ。2 行は 1 行にまとまる', () => {
    expect([...downsampleRows(new Map([[101, [301, 302]]]))]).toEqual([[50, [150, 151]]]);
    expect([...downsampleRows(new Map([[100, [300, 301]]]))]).toEqual([[50, [150, 151]]]);
    expect([...downsampleRows(new Map([[100, [10, 12]], [101, [11, 20]]]))]).toEqual([[50, [5, 10]]]);
  });

  it('UT-1838 b. 経度 0° をまたぐ区間は両端の区間に分かれる', () => {
    const rows = downsampleRows(new Map([[10, [0, 3, 8189, 8192]]]));
    expect([...rows]).toEqual([[5, [0, 2, 4094, 4096]]]);
    expect(angularBoxOf(rows)).toEqual({ x0: 4094, x1: 4097, y0: 5, y1: 5 });
  });

  it('UT-1838 c. 奇数の列から始まる区間は切り捨てた列から始まり、行の区間が昇順で重ならない', () => {
    const rows = downsampleRows(new Map([[20, [1001, 1010, 1011, 1013, 3001, 3002]], [21, [1009, 1016]]]));
    expect([...rows]).toEqual([[10, [500, 508, 1500, 1501]]]);
    for (const runs of rows.values()) for (let i = 2; i < runs.length; i += 2) expect(runs[i]!).toBeGreaterThan(runs[i - 1]!);
  });

  it('UT-1838 補 8,192 へ戻した物を縮めた範囲は、4,096 の基準で同じ方向へ戻した範囲を含む', () => {
    const target: Vec3 = unit3([0.9, 0.3, 0.2]);
    const k = [...Array(24).keys()].find((i) => fineFaceContains(i, target[0], target[1], target[2]) && Math.acos(FINE_FACE_AXES[i]!.center[0] * target[0] + FINE_FACE_AXES[i]!.center[1] * target[1] + FINE_FACE_AXES[i]!.center[2] * target[2]) < 0.3)!;
    const grid = createBitGrid(S, S);
    grid.bits.set(discMask(true, k, target, 2));
    const fine = backProjectWith(FINE_GEOMETRY, k, grid)!;
    expect(fine.rows.size).toBeGreaterThan(0);
    const coarse = downsampleRows(fine.rows);
    const sightings = mergePlates([{ face: k, plates: [{ mask: grid.bits, candidates: [{ groupId: 'room-sign', score: 0.5 }] }] }], true)!;
    expect(sightings).toHaveLength(1);
    expect(sightings[0]!.extentRle).toEqual(toExtentRle(coarse));
    // 8,192 の行の範囲の半分が 4,096 の行の範囲。
    const ys = [...fine.rows.keys()];
    expect(sightings[0]!.extentRle.y0).toBe(Math.min(...ys) >> 1);
    expect(sightings[0]!.extentRle.rows.length).toBe((Math.max(...ys) >> 1) - (Math.min(...ys) >> 1) + 1);
    // 6 面の幾何は従来の戻しと同じ。
    const wideGrid = createBitGrid(S, S);
    for (let b = 400; b < 420; b++) addRun(wideGrid, b, 400, 420);
    expect(backProjectWith(WIDE_GEOMETRY, FACE.front, wideGrid)).toEqual(backProject(FACE.front, wideGrid));
  });
});

describe('UT-1837 補 写りの形(ExtentRle・AngularBox)', () => {
  it('ExtentRle は y0 から最後の行までで、間の行は空。外接の範囲は両端を含み、全周の行は 0〜4,095', () => {
    const rows = new Map<number, number[]>([
      [5, [10, 20]],
      [7, [15, 30]],
    ]);
    expect(toExtentRle(rows)).toEqual({ y0: 5, rows: [[10, 20], [], [15, 30]] });
    expect(toExtentRle(new Map())).toEqual({ y0: 0, rows: [] });
    expect(angularBoxOf(rows)).toEqual({ x0: 10, x1: 29, y0: 5, y1: 7 });
    expect(angularBoxOf(new Map([[0, [0, W]]]))).toEqual({ x0: 0, x1: W - 1, y0: 0, y1: 0 });
    // 継ぎ目をまたぐ(4,000〜4,096 と 0〜50)。
    expect(angularBoxOf(new Map([[100, [0, 50, 4000, W]]]))).toEqual({ x0: 4000, x1: W + 49, y0: 100, y1: 100 });
    // 空きが 2 つあれば大きいほうの外側。
    expect(angularBoxOf(new Map([[1, [100, 200, 300, 400]]]))).toEqual({ x0: 100, x1: 399, y0: 1, y1: 1 });
  });
});
