// main/mask/hit-counter.ts(詳細設計 §73.12.2。単体試験仕様 test-unit/mask-4.yml の UT-9504・UT-9505)。bundle-editor の hit-counter.test.ts(UT-666)を、地点を imageId にして移したもの。
import { describe, expect, it } from 'vitest';
import { countItems, volumeCenter } from '../../../src/main/mask/hit-counter.ts';
import { HitLedger } from '../../../src/main/mask/hit-ledger.ts';
import type { Volume } from '../../../src/shared/be-core.ts';

// 数える地点は .nvr を持つ地点だけ(呼び手が渡す)。P3 は隠した地点でも数える。
const P1 = 1_000_000;
const P2 = 1_000_001;
const P3 = 2_000_000;
const PANOS = [
  { imageId: P1, position: [0, 0, 1.5] as const },
  { imageId: P2, position: [10, 0, 1.5] as const },
  { imageId: P3, position: [3, 0, 1.5] as const },
];
// 中心 V1 (9, 0)・V2 (−2, 0)。
const V1 = { key: 'kV1', center: [9, 0] as const };
const V2 = { key: 'kV2', center: [-2, 0] as const };

const PROCESSES = { pointCloud: { method: 'cut' }, panorama: { method: 'gaussian' } } as const;

describe('UT-9504 countItems は数える地点を、数え直しの要る区画の中心との水平の距離の最小の昇順に並べ、HitLedger に無い鍵だけを組にする', () => {
  it('UT-9504 a〜c', () => {
    const ledger = new HitLedger(PANOS.map((p) => p.imageId));
    ledger.record(P2, 'kV1', 'hit');
    expect(countItems(PANOS, [V1, V2], ledger)).toEqual([
      { pano: P2, keys: ['kV2'] },
      { pano: P1, keys: ['kV1', 'kV2'] },
      { pano: P3, keys: ['kV1', 'kV2'] },
    ]);
    expect(countItems(PANOS, [V1], ledger)).toEqual([
      { pano: P3, keys: ['kV1'] },
      { pano: P1, keys: ['kV1'] },
    ]);
    // 同じ鍵の区画が 2 つあっても 1 つに数える。
    expect(countItems(PANOS, [V1, V1], ledger)).toEqual(countItems(PANOS, [V1], ledger));
    // 数え終えた鍵だけなら組は無い。
    for (const p of PANOS) ledger.record(p.imageId, 'kV1', 'miss');
    expect(countItems(PANOS, [V1], ledger)).toEqual([]);
  });
});

describe('UT-9505 volumeCenter は volumeCorners の隅の x・y の平均(サイトの座標)を返す。垂直の区画は局所の座標でない', () => {
  it('UT-9505 a. 水平の矩形は中心、多角形は頂点の平均', () => {
    expect(volumeCenter({ id: 'r', name: 'r', shape: { type: 'rect', center: [1, 2], width: 2, depth: 4, rotationDeg: 30 }, zBottom: 0, zTop: 2, ...PROCESSES })).toEqual([
      expect.closeTo(1, 12),
      expect.closeTo(2, 12),
    ]);
    expect(volumeCenter({ id: 'p', name: 'p', shape: { type: 'polygon', points: [[0, 0], [4, 0], [4, 2], [1, 6]] }, zBottom: 0, zTop: 2, ...PROCESSES })).toEqual([
      expect.closeTo(2.25, 12),
      expect.closeTo(2, 12),
    ]);
  });

  it('UT-9505 b. 垂直の区画(面の点 (2, 1)・向き 90°)はサイトの座標の箱 x ∈ [1.75, 2.125]・y ∈ [0, 2] の中', () => {
    const v: Volume = {
      id: 'V1',
      name: 'V1',
      orientation: 'vertical',
      plane: { origin: [2, 1], headingDeg: 90 },
      shape: { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 },
      zBottom: -0.25,
      zTop: 0.125,
      ...PROCESSES,
    };
    const [x, y] = volumeCenter(v);
    // 局所の shape の中心 (0, 1.5) ではない。
    expect(x).toBeCloseTo(1.9375, 12);
    expect(y).toBeCloseTo(1, 12);
  });
});
