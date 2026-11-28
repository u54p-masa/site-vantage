// renderer/app/dataset-open.ts(機能設計 §2.8・詳細設計 §2.20・§4.46。test-unit/app-dataset-list.yml の UT-1010、test-unit/app-floors.yml の UT-756)。
import { describe, expect, it } from 'vitest';
import { chosenDataset, datasetOfKey, isRowDimmed, offFloorDatasets, type DatasetChoice } from '../../../src/renderer/app/dataset-open.ts';

describe('UT-1010 選んでいるデータセットは、上の枠で選んだもの(要約と今の地点が選んだ時点と同じで要約にある位置)、なければ今の地点のデータセット、それも無ければ先頭', () => {
  it('UT-1010 a〜i', () => {
    const A = { name: 'A' };
    const B = { name: 'B' };
    const P = [0, 1, 2, 3];
    const c: DatasetChoice = { source: A, key: '1/00000', position: 3 };
    expect(datasetOfKey('12/00003')).toBe(12);
    const got = [
      // a. 選んでいない・今の地点 1/00000
      chosenDataset(null, A, '1/00000', P),
      // b. 同じ要約・同じ地点で 3 を選んだ
      chosenDataset(c, A, '1/00000', P),
      // c. 地点が 2/00004 へ替わった(選んだ時点の鍵と違う)
      chosenDataset(c, A, '2/00004', P),
      // d. 地点が同じデータセットの 1/00001 へ替わった
      chosenDataset(c, A, '1/00001', P),
      // e. 要約が B へ替わった(同じ鍵)
      chosenDataset(c, B, '1/00000', P),
      // f. 選んだ位置が要約に無い
      chosenDataset({ source: A, key: '1/00000', position: 9 }, A, '1/00000', P),
      // g. 今の地点が無い・選んでいない
      chosenDataset(null, A, null, P),
      // h. 今の地点が無いときに選んだ(鍵 null 同士)
      chosenDataset({ source: A, key: null, position: 2 }, A, null, P),
      // i. 今の地点のデータセットが要約に無い・データセットが無い
      chosenDataset(null, A, '7/00000', P),
      chosenDataset(null, A, '1/00000', []),
    ];
    expect(got).toEqual([1, 3, 2, 1, 1, 1, 0, 2, 0, null]);
  });
});

describe('UT-756 一覧は階名を選んでいるとき、選択の階にない地点の行と、選択の階の地点を持たないデータセットの行を薄くする(今の地点のデータセットも例外にしない)', () => {
  it('UT-756 a〜d', () => {
    const panos = [
      { key: '0/0', dataset: 0, floor: 0 },
      { key: '0/1', dataset: 0, floor: 0 },
      { key: '1/0', dataset: 1, floor: 0 },
      { key: '1/1', dataset: 1, floor: 1 },
      { key: '2/0', dataset: 2, floor: 0 },
      { key: '3/0', dataset: 3, floor: 1 },
      { key: '4/0', dataset: 4, floor: null },
    ];
    const datasets = [0, 1, 2, 3, 4];
    const dimRows = (floor: readonly number[] | null) => new Set(panos.filter((p) => isRowDimmed(floor, p.floor)).map((p) => p.key));
    // a. F2(今の地点 2/0 のデータセット D2 も薄くする)
    expect([dimRows([1]), offFloorDatasets([1], panos, datasets)]).toEqual([new Set(['0/0', '0/1', '1/0', '2/0', '4/0']), new Set([0, 2, 4])]);
    // b. F1
    expect([dimRows([0]), offFloorDatasets([0], panos, datasets)]).toEqual([new Set(['1/1', '3/0', '4/0']), new Set([3, 4])]);
    // c. 全階
    expect([dimRows(null), offFloorDatasets(null, panos, datasets)]).toEqual([new Set(), new Set()]);
    // d. 同じ名の 2 階
    expect([dimRows([0, 1]), offFloorDatasets([0, 1], panos, datasets)]).toEqual([new Set(['4/0']), new Set([4])]);
  });
});
