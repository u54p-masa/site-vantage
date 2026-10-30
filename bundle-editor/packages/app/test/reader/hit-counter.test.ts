// reader/hit-counter.ts(詳細設計 §4.28。test-unit/app-edit-helper.yml の UT-666)。
import { describe, expect, it } from 'vitest';
import { countItems, volumeCenter } from '../../src/reader/hit-counter.ts';
import { HitLedger } from '../../src/reader/hit-ledger.ts';

// P4 は nvr を持たないので数える地点に入れない(読み取りプロセスは nvr を持つ地点だけを渡す)。P3 は hidden でも数える。
const ALL = [
  { key: 'P1', position: [0, 0, 1.5] as const, hasNvr: true },
  { key: 'P2', position: [10, 0, 1.5] as const, hasNvr: true },
  { key: 'P3', position: [3, 0, 1.5] as const, hasNvr: true },
  { key: 'P4', position: [1, 0, 1.5] as const, hasNvr: false },
];
const PANOS = ALL.filter((p) => p.hasNvr);
// 中心 V1 (9, 0, 50)・V2 (−2, 0, 1)。z を含めて測ると P1 が先頭になる。
const V1 = { key: 'kV1', center: [9, 0] as const };
const V2 = { key: 'kV2', center: [-2, 0] as const };

describe('UT-666 hit-counter は nvr を持つ全地点(hidden を含む)を、数え直しの要るボリュームの中心との水平の距離の最小の昇順に並べ、HitLedger に無い鍵だけを組にする', () => {
  it('UT-666 a・b', () => {
    const ledger = new HitLedger(PANOS.map((p) => p.key));
    ledger.record('P2', 'kV1', 'hit');
    expect(countItems(PANOS, [V1, V2], ledger)).toEqual([
      { pano: 'P2', keys: ['kV2'] },
      { pano: 'P1', keys: ['kV1', 'kV2'] },
      { pano: 'P3', keys: ['kV1', 'kV2'] },
    ]);
    expect(countItems(PANOS, [V1], ledger)).toEqual([
      { pano: 'P3', keys: ['kV1'] },
      { pano: 'P1', keys: ['kV1'] },
    ]);
    // 数え終えた鍵だけなら組は無い。
    for (const p of PANOS) ledger.record(p.key, 'kV1', 'miss');
    expect(countItems(PANOS, [V1], ledger)).toEqual([]);
  });

  it('UT-666 補 ボリュームの底面の中心(rect は中心、polygon は外接矩形の中心)', () => {
    expect(volumeCenter({ shape: { type: 'rect', center: [1, 2], width: 2, depth: 4, rotationDeg: 30 } })).toEqual([1, 2]);
    expect(volumeCenter({ shape: { type: 'polygon', points: [[0, 0], [4, 0], [4, 2], [1, 6]] } })).toEqual([2, 3]);
  });
});
