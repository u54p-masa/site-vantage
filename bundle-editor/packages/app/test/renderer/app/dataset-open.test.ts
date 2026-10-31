// renderer/app/dataset-open.ts と、一覧の部品 dataset-list.ts の配線(機能設計 §2.8・詳細設計 §4.22。test-unit/app-renderer.yml の UT-512、test-unit/app-floors.yml の UT-756)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NO_OPEN, datasetOfKey, isRowDimmed, offFloorDatasets, openOf, toggled, withCurrent, withFloor, type DatasetOpenState } from '../../../src/renderer/app/dataset-open.ts';

const sorted = (s: ReadonlySet<number>): number[] => [...s].sort((a, b) => a - b);

describe('UT-512 一覧のデータセットは既定で畳み、今の地点が替わるたびにその地点を含むデータセットだけを広げ、利用者が畳んだものは地点が替わるまで広げ直さない', () => {
  it('UT-512 a〜f', () => {
    const A = { name: 'A' };
    const B = { name: 'B' };
    // a: 既定はどのデータセットも広げていない。
    expect(sorted(openOf(NO_OPEN, A))).toEqual([]);
    expect(datasetOfKey('12/00003')).toBe(12);
    // b: 最初の地点 1/00000 で 1 だけを広げる。null は変えない。
    let s: DatasetOpenState = withCurrent(NO_OPEN, A, '1/00000');
    expect(sorted(openOf(s, A))).toEqual([1]);
    expect(withCurrent(s, A, null)).toBe(s);
    // c: 見出しで 3 を広げ、今の地点のデータセット 1 を畳む。
    s = toggled(s, A, 3);
    s = toggled(s, A, 1);
    expect(sorted(openOf(s, A))).toEqual([3]);
    // d: 地点が 2/00004 へ替わると 2 を広げ、利用者が広げた 3・畳んだ 1 はそのまま。
    s = withCurrent(s, A, '2/00004');
    expect(sorted(openOf(s, A))).toEqual([2, 3]);
    // e: 既に広げているデータセットの中の移動は状態を変えない(同じオブジェクト)。
    expect(withCurrent(s, A, '2/00007')).toBe(s);
    // f: 一覧の元が替わる(別の bundle)と全部畳んだ状態から始まり、その最初の地点のデータセットだけを広げる。
    expect(sorted(openOf(s, B))).toEqual([]);
    expect(sorted(openOf(withCurrent(s, B, '0/00000'), B))).toEqual([0]);
    expect(sorted(openOf(toggled(s, B, 5), B))).toEqual([5]);
  });

  it('UT-512 g 部品は畳んだ状態で始まり、今の地点の変化だけで開閉を更新する(開閉と要約は untracked で読む)', () => {
    const src = readFileSync(join(process.cwd(), 'packages/app/src/renderer/app/dataset-list.ts'), 'utf8');
    expect(src).toMatch(/readonly #open = signal<DatasetOpenState>\(NO_OPEN\);/);
    expect(src).toMatch(/const key = this\.nav\.current\(\);\s*if \(key === null\) return;\s*untracked\(\(\) => this\.#open\.set\(withCurrent\(this\.#open\(\), this\.#session\.summary\(\), key\)\)\);/);
    expect(src).toMatch(/return openOf\(this\.#open\(\), this\.#session\.summary\(\)\)\.has\(position\);/);
    expect(src).toMatch(/this\.#open\.set\(toggled\(this\.#open\(\), this\.#session\.summary\(\), position\)\);/);
  });
});

describe('UT-756 一覧は 1 つの階を選んでいるとき他の階の地点の行を薄くし、その階の地点も今の地点も持たないデータセットの見出しを薄くして、選択が変わった時点で畳む', () => {
  it('UT-756 a〜d', () => {
    const S = { name: 'S' };
    const panos = [
      { key: '0/0', dataset: 0, floor: 0 },
      { key: '0/1', dataset: 0, floor: 0 },
      { key: '1/0', dataset: 1, floor: 0 },
      { key: '1/1', dataset: 1, floor: 1 },
      { key: '2/0', dataset: 2, floor: 0 },
      { key: '3/0', dataset: 3, floor: 1 },
    ];
    const datasets = [0, 1, 2, 3];
    const current = '2/0';
    const dimRows = (floor: number | null) => new Set(panos.filter((p) => isRowDimmed(floor, p.floor)).map((p) => p.key));
    let s: DatasetOpenState = { source: S, open: new Set(datasets) };
    // a. F2
    const offA = offFloorDatasets(1, panos, datasets, current);
    s = withFloor(s, S, offA);
    expect(dimRows(1)).toEqual(new Set(['0/0', '0/1', '1/0', '2/0']));
    expect(offA).toEqual(new Set([0]));
    expect(sorted(openOf(s, S))).toEqual([1, 2, 3]);
    // b. D0 を広げ、同じ選択のまま読み直す(畳み直さない)
    s = toggled(s, S, 0);
    expect(sorted(openOf(s, S))).toEqual([0, 1, 2, 3]);
    // c. F1
    const offC = offFloorDatasets(0, panos, datasets, current);
    s = withFloor(s, S, offC);
    expect(offC).toEqual(new Set([3]));
    expect(sorted(openOf(s, S))).toEqual([0, 1, 2]);
    // d. 全階
    const offD = offFloorDatasets(null, panos, datasets, current);
    s = withFloor(s, S, offD);
    expect(dimRows(null)).toEqual(new Set());
    expect(offD).toEqual(new Set());
    expect(sorted(openOf(s, S))).toEqual([0, 1, 2]);
  });
});
