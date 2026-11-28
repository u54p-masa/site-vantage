// shared/plate-cluster.ts(詳細設計 §16.7、機能設計 §15.7)。結ぶ対・まとめ・読む写りの選び・分け・代表・確度の上げ・位置と向き・残す読み・近いパノラマ。
// 写りと読みは DTO を直接作り、期待は手で決めた値(IoU の境の位置は IoU の定義から逆に求めた値)。
import { describe, expect, it } from 'vitest';
import type { Confidence, CylinderShape, DirectionClass, PlaneShape, Reading, Vec3Tuple } from '../../src/shared/plate-api.ts';
import {
  type ClusterItem,
  type DecideItem,
  KEEP_READINGS,
  MAX_READS,
  NEAR_PANOS,
  clusterItems,
  decideReadings,
  linkable,
  nearPanos,
  nextReadIndex,
  sightingQuality,
  splitByText,
} from '../../src/shared/plate-cluster.ts';
import { matchKey } from '../../src/shared/plate-text.ts';

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** 壁の板。法線を z 軸のまわりに deg 回した向き(パノラマは −y の側)。右 e1・上 e2 = +z。 */
const plate = (center: Vec3Tuple, over: { deg?: number; w?: number; h?: number; fitted?: boolean; n?: Vec3Tuple } = {}): PlaneShape => {
  const a = rad(over.deg ?? 0);
  return {
    kind: 'plane',
    center,
    n: over.n ?? [Math.sin(a), -Math.cos(a), 0],
    e1: [Math.cos(a), Math.sin(a), 0],
    e2: [0, 0, 1],
    w: over.w ?? 0.2,
    h: over.h ?? 0.1,
    fitted: over.fitted ?? true,
  };
};

/** 水平な配管(z = 2、パノラマは下)。軸を z 軸のまわりに deg 回した向き。 */
const pipe = (center: Vec3Tuple, deg = 0, fitted = true): CylinderShape => {
  const a = rad(deg);
  return {
    kind: 'cylinder',
    center,
    n: [0, 0, -1],
    axis: [Math.cos(a), Math.sin(a), 0],
    axisPoint: [center[0], center[1], center[2] + 0.05],
    radius: 0.05,
    tRange: [-0.1, 0.1],
    phiRange: [-0.5, 0.5],
    fitted,
  };
};

const target = (shape: PlaneShape | CylinderShape, groupId = 'g') => ({ groupId, shape });

const reading = (text: string, confidence: Confidence, over: { directionClass?: DirectionClass; direction3d?: Vec3Tuple | null; cropId?: string } = {}): Reading => ({
  cropId: over.cropId ?? 'c',
  vlm: { status: 'ok', readable: true, lines: [text], items: {}, arrow: { kind: 'none' } },
  ocr: { status: 'ok', lines: [], meanScore: 0 },
  confidence,
  adopted: text,
  normalized: text,
  key: matchKey(text),
  directionClass: over.directionClass ?? 'absent',
  direction3d: over.direction3d ?? null,
});

const decideItem = (id: string, imageId: number, quality: number, r: Reading, shape: PlaneShape | CylinderShape = plate([0, 0, 0])): DecideItem => ({ id, imageId, quality, shape, reading: r });

describe('UT-1869 linkable', () => {
  const base = plate([0, 0, 1.5]);
  it('a. 中心 30 cm は結び、31 cm は結ばない(まとめる距離 30 cm)', () => {
    expect(linkable(target(base), target(plate([0, -0.3, 1.5])), 0.3)).toBe(true);
    expect(linkable(target(base), target(plate([0, -0.31, 1.5])), 0.3)).toBe(false);
  });
  it('b. 法線の角 45° は結び、46° は結ばない', () => {
    expect(linkable(target(base), target(plate([0, 0, 1.5], { deg: 45 })), 0.3)).toBe(true);
    expect(linkable(target(base), target(plate([0, 0, 1.5], { deg: 46 })), 0.3)).toBe(false);
  });
  it('c. 円筒どうしは軸の角 20° は結び、21° は結ばず、逆向きの 10° は結ぶ', () => {
    const p = pipe([0, 0, 2]);
    expect(linkable(target(p), target(pipe([0, 0, 2], 20)), 0.3)).toBe(true);
    expect(linkable(target(p), target(pipe([0, 0, 2], 21)), 0.3)).toBe(false);
    expect(linkable(target(p), target(pipe([0, 0, 2], 190)), 0.3)).toBe(true);
  });
  it('d. 平らな面と円筒は結ばない', () => {
    expect(linkable(target(plate([0, 0, 2])), target(pipe([0, 0, 2])), 0.3)).toBe(false);
  });
  it('e. 別のグループは結ばない', () => {
    expect(linkable(target(base, 'g'), target(base, 'h'), 0.3)).toBe(false);
  });
  it('f. 隣に並ぶ同じ大きさの写りは IoU 0.2 で結び、0.19 で結ばない', () => {
    // 20 × 10 cm を e1 に d ずらすと IoU = (0.2 − d) / (0.2 + d)。d = 0.2 (1 − I) / (1 + I)。
    const shiftFor = (iou: number): number => (0.2 * (1 - iou)) / (1 + iou);
    expect(linkable(target(base), target(plate([shiftFor(0.2), 0, 1.5])), 0.3)).toBe(true);
    expect(linkable(target(base), target(plate([shiftFor(0.19), 0, 1.5])), 0.3)).toBe(false);
  });
  it('g. 小さい写り(5 × 2 cm、IoU 0.05)の中心が基準の範囲の中なら結ぶ', () => {
    expect(linkable(target(base), target(plate([0.05, 0, 1.52], { w: 0.05, h: 0.02 })), 0.3)).toBe(true);
    // 向きを入れ替えても(大きいほうの中心が小さいほうの範囲の外でも、小さいほうの中心が大きいほうの中)結ぶ。
    expect(linkable(target(plate([0.05, 0, 1.52], { w: 0.05, h: 0.02 })), target(base), 0.3)).toBe(true);
  });
});

describe('UT-1870 clusterItems', () => {
  const item = (sightingId: number, center: Vec3Tuple, quality = 0.5, imageId = sightingId): ClusterItem => ({ sightingId, imageId, groupId: 'g', shape: plate(center), quality });
  it('a. A–B と B–C だけが結べる 3 つは 1 つのまとめ', () => {
    const items = [item(1, [0, 0, 1.5]), item(2, [0, -0.25, 1.5]), item(3, [0, -0.5, 1.5])];
    expect(linkable(items[0]!, items[2]!, 0.3)).toBe(false);
    expect(clusterItems(items, 0.3).map((c) => [...c].sort())).toEqual([[1, 2, 3]]);
  });
  it('b. 格子の境の両側 1 cm の 2 つは 1 つのまとめ、離れた写りは別', () => {
    const items = [item(1, [0, 0.29, 1.5]), item(2, [0, 0.31, 1.5]), item(3, [0, 5, 1.5])];
    expect(clusterItems(items, 0.3).map((c) => [...c].sort())).toEqual([[1, 2], [3]]);
  });
  it('c. 良さの同じ写りは画像 ID 3 → 9 の順、良さの高い写りが先', () => {
    const items = [item(1, [0, 0, 1.5], 0.5, 9), item(2, [0, -0.01, 1.5], 0.5, 3), item(3, [0, -0.02, 1.5], 0.8, 20)];
    expect(clusterItems(items, 0.3)).toEqual([[3, 2, 1]]);
  });
});

describe('UT-1871 読む写りの選び', () => {
  it('良さは cos(見る角) × min(1, px/64)、far は 0', () => {
    expect(sightingQuality(0, 128, null)).toBe(1);
    expect(sightingQuality(0, 64, null)).toBe(1);
    expect(sightingQuality(0, 32, null)).toBe(0.5);
    expect(sightingQuality(60, 128, null)).toBeCloseTo(0.5, 12);
    expect(sightingQuality(60, 32, null)).toBeCloseTo(0.25, 12);
    expect(sightingQuality(0, 128, 'far')).toBe(0);
  });
  // 良さの高い順の 6 つ(最後は far)。
  const order = [{ quality: 1 }, { quality: 1 }, { quality: 0.5 }, { quality: 0.5 }, { quality: 0.25 }, { quality: 0 }];
  /** 読む写りの数 2 で、order の添え字ごとの結果を当てて読んだ添え字の列。 */
  const run = (outcome: (i: number) => Reading | 'failed', readCount = 2): number[] => {
    const read: number[] = [];
    const results: (Reading | 'failed')[] = [];
    for (let next = nextReadIndex(order, results, readCount); next !== null; next = nextReadIndex(order, results, readCount)) {
      read.push(next);
      results.push(outcome(next));
    }
    return read;
  };
  it('a. 1 つ目が high なら 2 つ読んで止まる', () => {
    expect(run((i) => reading('A', i === 0 ? 'high' : 'review'))).toEqual([0, 1]);
  });
  it('b. 1・2 つ目が review、3 つ目が mid なら 3 つで止まる', () => {
    expect(run((i) => reading('A', i === 2 ? 'mid' : 'review'))).toEqual([0, 1, 2]);
  });
  it('c. 全部 review なら 4 つで止まる', () => {
    expect(run(() => reading('A', 'review'))).toEqual([0, 1, 2, 3]);
    expect(MAX_READS).toBe(4);
  });
  it('d. 2 つ目が両方の読み手の失敗なら数えずに 3 つ目を読む', () => {
    expect(run((i) => (i === 1 ? 'failed' : reading('A', i === 0 ? 'high' : 'review')))).toEqual([0, 1, 2]);
  });
  it('全部の失敗では良さ 0 の写り(far)を読まずに尽きる', () => {
    expect(run(() => 'failed')).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('UT-1872 splitByText', () => {
  const s = (sightingId: number, center: Vec3Tuple, r: Reading | null) => ({ sightingId, center, reading: r });
  it('a. 機械室1・機械室1・電気室2 は 2 つに分かれ、読まなかった写りは電気室2 の組に入る', () => {
    const groups = splitByText([
      s(1, [0, 0, 0], reading('機械室1', 'high')),
      s(2, [0.01, 0, 0], reading('機械室1', 'mid')),
      s(3, [1, 0, 0], reading('電気室2', 'mid')),
      s(4, [1.02, 0, 0], null),
    ]);
    expect(groups).toEqual([[1, 2], [3, 4]]);
  });
  it('b. ABC-100・ABC-10O・ABC-109 は分けない', () => {
    expect(splitByText([s(1, [0, 0, 0], reading('ABC-100', 'high')), s(2, [0, 0, 0], reading('ABC-10O', 'mid')), s(3, [0, 0, 0], reading('ABC-109', 'mid'))])).toEqual([[1, 2, 3]]);
  });
  it('c. ABCD・ABXY(近さ 0.5)は分けない', () => {
    expect(splitByText([s(1, [0, 0, 0], reading('ABCD', 'high')), s(2, [0, 0, 0], reading('ABXY', 'high'))])).toEqual([[1, 2]]);
  });
  it('要確認以下の読みは組を作らず、最も近い組へ入る', () => {
    const groups = splitByText([
      s(1, [0, 0, 0], reading('機械室1', 'high')),
      s(2, [1, 0, 0], reading('電気室2', 'high')),
      s(3, [0.1, 0, 0], reading('電気室2', 'review')),
    ]);
    expect(groups).toEqual([[1, 3], [2]]);
  });
});

describe('UT-1873 代表', () => {
  it('a. mid(良さ 0.9)と high(0.5)は high', () => {
    expect(decideReadings([decideItem('m', 1, 0.9, reading('A', 'mid')), decideItem('h', 2, 0.5, reading('B', 'high'))], 'none').representative).toBe('h');
  });
  it('b. high どうしは良さ 0.8', () => {
    expect(decideReadings([decideItem('x', 1, 0.6, reading('A', 'high')), decideItem('y', 2, 0.8, reading('B', 'high'))], 'none').representative).toBe('y');
  });
  it('c. 同じ確度と良さは画像 ID 2', () => {
    expect(decideReadings([decideItem('x', 7, 0.5, reading('A', 'high')), decideItem('y', 2, 0.5, reading('B', 'high'))], 'none').representative).toBe('y');
  });
});

describe('UT-1874 確度の上げ', () => {
  const conf = (items: DecideItem[]): Confidence => decideReadings(items, 'none').confidence;
  it('a. review と review で同じ鍵は mid', () => {
    expect(conf([decideItem('a', 1, 0.9, reading('ABC-100', 'review')), decideItem('b', 2, 0.5, reading('ABC-1O0', 'review'))])).toBe('mid');
  });
  it('b. mid と review で同じ鍵は high', () => {
    expect(conf([decideItem('a', 1, 0.9, reading('ABC-100', 'mid')), decideItem('b', 2, 0.5, reading('ABC-100', 'review'))])).toBe('high');
  });
  it('c. high と high は high のまま', () => {
    expect(conf([decideItem('a', 1, 0.9, reading('ABC-100', 'high')), decideItem('b', 2, 0.5, reading('ABC-100', 'high'))])).toBe('high');
  });
  it('d. review と review で違う鍵は上げない', () => {
    expect(conf([decideItem('a', 1, 0.9, reading('ABC-100', 'review')), decideItem('b', 2, 0.5, reading('XYZ', 'review'))])).toBe('review');
  });
  it('e. 全部 unreadable は上げない', () => {
    expect(conf([decideItem('a', 1, 0.9, reading('', 'unreadable')), decideItem('b', 2, 0.5, reading('', 'unreadable'))])).toBe('unreadable');
  });
  it('f. 同じ写り(同じ画像)の 2 回の読みは上げない', () => {
    expect(conf([decideItem('a', 1, 0.9, reading('ABC-100', 'review')), decideItem('b', 1, 0.5, reading('ABC-100', 'review'))])).toBe('review');
  });
});

describe('UT-1875 位置と法線', () => {
  it('a. 中心は良さの重みの平均 (0.075, 0, 0)、逆向きの法線は反転してから足す', () => {
    const d = decideReadings(
      [decideItem('a', 1, 1, reading('A', 'high'), plate([0, 0, 0], { n: [0, 1, 0] })), decideItem('b', 2, 3, reading('A', 'high'), plate([0.1, 0, 0], { w: 0.3, h: 0.15 }))],
      'none',
    );
    expect(d.representative).toBe('b');
    expect(d.shape.center[0]).toBeCloseTo(0.075, 12);
    expect(d.shape.center[1]).toBeCloseTo(0, 12);
    expect(d.shape.n).toEqual([0, -1, 0]);
    expect(d.planeUnknown).toBe(false);
    // 幅と高さは代表のもの。
    expect(d.shape.kind === 'plane' && [d.shape.w, d.shape.h]).toEqual([0.3, 0.15]);
  });
  it('a′. 向きの違う法線は良さで重み付けして平均する(1 対 1 で 0° と 90° なら 45°)', () => {
    const d = decideReadings([decideItem('a', 1, 0.5, reading('A', 'high'), plate([0, 0, 0])), decideItem('b', 2, 0.5, reading('A', 'high'), plate([0, 0, 0], { n: [1, 0, 0] }))], 'none');
    expect(d.shape.n[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(d.shape.n[1]).toBeCloseTo(-Math.SQRT1_2, 12);
  });
  it('b. fitted が偽の写りは平均に含めない', () => {
    const d = decideReadings(
      [
        decideItem('a', 1, 1, reading('A', 'review'), plate([0, 0, 0])),
        decideItem('b', 2, 3, reading('A', 'review'), plate([0.1, 0, 0])),
        decideItem('c', 3, 5, reading('A', 'review'), plate([1, 0, 0], { fitted: false })),
      ],
      'none',
    );
    expect(d.shape.center[0]).toBeCloseTo(0.075, 12);
    expect(d.planeUnknown).toBe(false);
    expect(d.shape.fitted).toBe(true);
  });
  it('c. 全部 fitted 偽なら単純な平均で planeUnknown', () => {
    const d = decideReadings(
      [decideItem('a', 1, 1, reading('A', 'review'), plate([0, 0, 0], { fitted: false })), decideItem('b', 2, 3, reading('A', 'review'), plate([0.3, 0, 0], { fitted: false }))],
      'none',
      [{ shape: plate([0.6, 0, 0], { fitted: false }), quality: 0 }],
    );
    expect(d.shape.center[0]).toBeCloseTo(0.3, 12);
    expect(d.planeUnknown).toBe(true);
    expect(d.shape.fitted).toBe(false);
  });
  it('読まなかった写りの形も位置の平均に入る', () => {
    const d = decideReadings([decideItem('a', 1, 1, reading('A', 'high'), plate([0, 0, 0]))], 'none', [{ shape: plate([0.4, 0, 0]), quality: 1 }]);
    expect(d.shape.center[0]).toBeCloseTo(0.2, 12);
  });
});

describe('UT-1876 向きの確度', () => {
  const one = (deg: number): Reading => reading('EXIT', 'high', { directionClass: 'one', direction3d: [Math.cos(rad(deg)), 0, Math.sin(rad(deg))] });
  const dirOf = (items: DecideItem[]) => decideReadings(items, 'arrow').direction;
  it('a. 2 つの one で角 29° は high、31° は review', () => {
    expect(dirOf([decideItem('a', 1, 0.9, one(0)), decideItem('b', 2, 0.5, one(29))]).confidence).toBe('high');
    expect(dirOf([decideItem('a', 1, 0.9, one(0)), decideItem('b', 2, 0.5, one(31))]).confidence).toBe('review');
  });
  it('b. 1 つの読みは review', () => {
    expect(dirOf([decideItem('a', 1, 0.9, one(0))])).toEqual({ kind: 'arrow', class: 'one', vector: [1, 0, 0], confidence: 'review' });
  });
  it('c. both と both は high', () => {
    const both = reading('EXIT', 'high', { directionClass: 'both' });
    expect(dirOf([decideItem('a', 1, 0.9, both), decideItem('b', 2, 0.5, both)])).toEqual({ kind: 'arrow', class: 'both', vector: null, confidence: 'high' });
  });
  it('d. +a と −a は review', () => {
    expect(dirOf([decideItem('a', 1, 0.9, one(0)), decideItem('b', 2, 0.5, one(180))]).confidence).toBe('review');
  });
  it('区分の違う読みは数えず、向きの読み方が none なら向き無し', () => {
    expect(dirOf([decideItem('a', 1, 0.9, one(0)), decideItem('b', 2, 0.5, reading('EXIT', 'high', { directionClass: 'unknown' }))]).confidence).toBe('review');
    expect(decideReadings([decideItem('a', 1, 0.9, one(0))], 'none').direction).toEqual({ kind: 'none', class: 'absent', vector: null, confidence: null });
  });
});

describe('UT-1877 読めない記録と近いパノラマ', () => {
  it('far と oblique の写りだけのまとめは unreadable で代表無し、近い 3 枚と距離', () => {
    const d = decideReadings([], 'arrow', [
      { shape: plate([0, 0, 0], { fitted: false }), quality: sightingQuality(0, 10, 'far') },
      { shape: plate([0.2, 0, 0], { fitted: false }), quality: sightingQuality(80, 100, 'oblique') },
    ]);
    expect(d.confidence).toBe('unreadable');
    expect(d.representative).toBeNull();
    expect(d.keep).toEqual([]);
    expect(d.planeUnknown).toBe(true);
    expect(d.direction).toEqual({ kind: 'arrow', class: 'unknown', vector: null, confidence: null });
    // 対象のパノラマ 5 枚(画像 ID 13 は飛ばしたもの。飛ばしたものも候補に含む)。
    const panos = [
      { imageId: 11, position: [4, 0, 0] as Vec3Tuple },
      { imageId: 12, position: [0, 2, 0] as Vec3Tuple },
      { imageId: 13, position: [0, 0, 1] as Vec3Tuple },
      { imageId: 14, position: [5, 0, 0] as Vec3Tuple },
      { imageId: 15, position: [0, -3, 0] as Vec3Tuple },
    ];
    expect(nearPanos([0, 0, 0], panos)).toEqual([{ imageId: 13, distance: 1 }, { imageId: 12, distance: 2 }, { imageId: 15, distance: 3 }]);
    expect(NEAR_PANOS).toBe(3);
  });
});

describe('UT-1878 残す読み', () => {
  it('6 つの読みで代表の良さが 3 番目なら、代表と他の良さの高い 3 つ', () => {
    const items = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4].map((q, i) => decideItem(`r${i}`, i + 1, q, reading('A', i === 2 ? 'high' : 'review')));
    const d = decideReadings(items, 'none');
    expect(d.representative).toBe('r2');
    expect(d.keep).toEqual(['r2', 'r0', 'r1', 'r3']);
    expect(KEEP_READINGS).toBe(4);
  });
});

describe('UT-W1032 plate-cluster.ts の分岐', () => {
  it('写り 1 つのまとめと空の列', () => {
    expect(clusterItems([{ sightingId: 5, imageId: 1, groupId: 'g', shape: plate([0, 0, 0]), quality: 1 }], 0.3)).toEqual([[5]]);
    expect(clusterItems([], 0.3)).toEqual([]);
    // まとめる距離が 0 以下でも投げず、同じ中心の写りだけを結ぶ。
    expect(clusterItems([{ sightingId: 1, imageId: 1, groupId: 'g', shape: plate([0, 0, 0]), quality: 1 }, { sightingId: 2, imageId: 2, groupId: 'g', shape: plate([0, 0, 0]), quality: 1 }], 0)).toEqual([[1, 2]]);
  });
  it('読みの無いまとめ(形も無い)は投げずに読めない', () => {
    const d = decideReadings([], 'none');
    expect(d).toMatchObject({ representative: null, confidence: 'unreadable', planeUnknown: true, keep: [] });
    expect(d.shape.fitted).toBe(false);
  });
  it('組が 3 つで 2 つだけ合わさる分け', () => {
    const s = (id: number, text: string, x: number) => ({ sightingId: id, center: [x, 0, 0] as Vec3Tuple, reading: reading(text, 'high') });
    // ACDE と ACXY は近さ 0.5(合わさる)、QRTUV は両方と 0.5 未満。
    expect(splitByText([s(1, 'ACDE', 0), s(2, 'ACXY', 0), s(3, 'QRTUV', 1)])).toEqual([[1, 2], [3]]);
  });
  it('読みが 1 つも無い・中以上が 1 つだけの分けは全部を 1 組', () => {
    expect(splitByText([{ sightingId: 1, center: [0, 0, 0], reading: null }, { sightingId: 2, center: [1, 0, 0], reading: null }])).toEqual([[1, 2]]);
    expect(splitByText([{ sightingId: 1, center: [0, 0, 0], reading: reading('A', 'high') }, { sightingId: 2, center: [1, 0, 0], reading: reading('B', 'review') }])).toEqual([[1, 2]]);
  });
  it('対象のパノラマが 2 枚なら 2 枚、同じ距離は画像 ID の昇順', () => {
    expect(nearPanos([0, 0, 0], [{ imageId: 9, position: [1, 0, 0] }, { imageId: 3, position: [0, 1, 0] }])).toEqual([{ imageId: 3, distance: 1 }, { imageId: 9, distance: 1 }]);
  });
  it('残す読みがちょうど 4', () => {
    const items = [0.4, 0.3, 0.2, 0.1].map((q, i) => decideItem(`r${i}`, i + 1, q, reading('A', 'review')));
    expect(decideReadings(items, 'none').keep).toEqual(['r0', 'r1', 'r2', 'r3']);
  });
  it('読む写りの数の範囲の外は 1〜4 に収め、order が空なら null', () => {
    expect(nextReadIndex([], [], 2)).toBeNull();
    expect(nextReadIndex([{ quality: 1 }, { quality: 1 }], [reading('A', 'review')], 0)).toBe(1);
    expect(nextReadIndex([{ quality: 1 }, { quality: 1 }], [reading('A', 'high')], 0)).toBeNull();
    const order = Array.from({ length: 6 }, () => ({ quality: 1 }));
    expect(nextReadIndex(order, Array.from({ length: 4 }, () => reading('A', 'review')), 9)).toBeNull();
  });
  it('結んだ組をさらに結ぶ鎖(0–3・1–2・2–3)も 1 つのまとめで、同じ良さと画像 ID は sightingId の順', () => {
    const at = (sightingId: number, y: number): ClusterItem => ({ sightingId, imageId: 1, groupId: 'g', shape: plate([0, y, 1.5]), quality: 0.5 });
    expect(clusterItems([at(10, 0), at(11, -0.5), at(12, -0.35), at(13, -0.1)], 0.3)).toEqual([[10, 11, 12, 13]]);
  });
  it('確度・良さ・画像 ID が同じ読みは id の順で代表と残す読みを決める', () => {
    const items = ['r3', 'r1', 'r2'].map((id) => decideItem(id, 1, 0.5, reading('A', 'review')));
    const d = decideReadings(items, 'none');
    expect(d.representative).toBe('r1');
    expect(d.keep).toEqual(['r1', 'r2', 'r3']);
  });
  it('大きさ 0 の写りどうしは IoU 0 で、中心が同じなら結ぶ', () => {
    expect(linkable(target(plate([0, 0, 0], { w: 0, h: 0 })), target(plate([0, 0, 0], { w: 0, h: 0 })), 0.3)).toBe(true);
    expect(linkable(target(plate([0, 0, 0], { w: 0, h: 0 })), target(plate([0.01, 0, 0], { w: 0, h: 0 })), 0.3)).toBe(false);
  });
  it('写りの良さの範囲の外', () => {
    expect(sightingQuality(Number.NaN, 64, null)).toBe(0);
    expect(sightingQuality(100, 64, null)).toBe(0);
    expect(sightingQuality(0, -5, null)).toBe(0);
  });
  it('円筒の範囲の重なり(軸に沿ってずれた写り)', () => {
    const a = pipe([0, 0, 2]);
    // 軸に沿って 5 cm ずれた同じ大きさ(IoU = 0.15 / 0.25 = 0.6)は結び、19 cm ずれ(中心は範囲の外、IoU 0.01/0.39)は結ばない。
    expect(linkable(target(a), target(pipe([0.05, 0, 2])), 0.3)).toBe(true);
    expect(linkable(target(a), target(pipe([0.19, 0, 2])), 0.3)).toBe(false);
  });
  it('円筒の平均は軸を代表の向きにそろえ、外向きを軸に直交させる', () => {
    const d = decideReadings([decideItem('a', 1, 1, reading('N2', 'high'), pipe([0, 0, 2])), decideItem('b', 2, 1, reading('N2', 'review'), pipe([0.1, 0, 2], 180))], 'none');
    expect(d.shape.kind).toBe('cylinder');
    if (d.shape.kind === 'cylinder') {
      expect(d.shape.axis[0]).toBeCloseTo(1, 12);
      expect(d.shape.center[0]).toBeCloseTo(0.05, 12);
      expect(d.shape.n).toEqual([0, 0, -1]);
    }
  });
  it('平らな面と円筒が混ざるときは代表と同じ形だけを平均する', () => {
    const d = decideReadings([decideItem('a', 1, 1, reading('A', 'high'), plate([0, 0, 0])), decideItem('b', 2, 1, reading('A', 'review'), pipe([1, 0, 0]))], 'none');
    expect(d.shape.center).toEqual([0, 0, 0]);
  });
  it('fitted の写りの良さが全部 0 なら等しい重み', () => {
    const d = decideReadings([decideItem('a', 1, 0, reading('A', 'high'), plate([0, 0, 0])), decideItem('b', 2, 0, reading('A', 'review'), plate([0.2, 0, 0]))], 'none');
    expect(d.shape.center[0]).toBeCloseTo(0.1, 12);
  });
});
