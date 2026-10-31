// renderer/services/dataset-style.ts(詳細設計 §4.36・§2.17。test-unit/app-dataset-style.yml の UT-830〜UT-835・UT-W291)。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_COLORS,
  colorOfDataset,
  defaultColorOf,
  normalizeColor,
  numberedLabels,
  parseStoredColors,
  resolveDatasetColors,
  storedColorsText,
} from '../../../src/renderer/services/dataset-style.ts';

const K = ['#56b4e9', '#d55e00', '#009e73', '#ffaabb', '#0072b2', '#f0e442', '#cc79a7', '#e69f00', '#44bb99', '#dddddd'];

describe('UT-830 既定の色は機能設計の 10 色をその順で小文字で持ち、defaultColorOf は位置を 10 で割った余りの色を返す', () => {
  it('UT-830 1・2', () => {
    expect(DEFAULT_DATASET_COLORS).toEqual(K);
    expect(DEFAULT_DATASET_COLORS).toHaveLength(10);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(defaultColorOf)).toEqual(K);
    expect([10, 11, 19, 20, 23].map(defaultColorOf)).toEqual([K[0], K[1], K[9], K[0], K[3]]);
  });
});

describe('UT-831 normalizeColor は # と 16 進 6 桁だけを受けて小文字にし、形の合わない値は null', () => {
  it('UT-831 1・2', () => {
    expect(['#56b4e9', '#56B4E9', '#AbCdEf', '#000000', '#FFFFFF'].map(normalizeColor)).toEqual(['#56b4e9', '#56b4e9', '#abcdef', '#000000', '#ffffff']);
    const bad = ['56b4e9', '#56b4e', '#56b4e90', '#fff', '#56b4eg', ' #56b4e9', '#56b4e9 ', '', 'red', 'rgb(0, 0, 0)', '##56b4e9'];
    expect(bad.map(normalizeColor)).toEqual(bad.map(() => null));
  });
});

describe('UT-832 parseStoredColors は JSON として読めない・version が 1 でない・colors がオブジェクトでない値を、例外を投げずに空として読む', () => {
  it('UT-832 1. a 読める', () => {
    expect(parseStoredColors('{"version":1,"colors":{"ds_a":"#d55e00","ds_b":"#009e73"}}')).toEqual(new Map([['ds_a', '#d55e00'], ['ds_b', '#009e73']]));
  });

  it('UT-832 2. b 空として読む', () => {
    const texts = [
      'not json',
      '',
      'null',
      '[]',
      '1',
      '{"colors":{"ds_a":"#d55e00"}}',
      '{"version":2,"colors":{"ds_a":"#d55e00"}}',
      '{"version":"1","colors":{"ds_a":"#d55e00"}}',
      '{"version":1,"colors":["#d55e00"]}',
      '{"version":1,"colors":null}',
      '{"version":1,"colors":"#d55e00"}',
      '{"version":1}',
    ];
    for (const text of texts) expect(parseStoredColors(text)).toEqual(new Map());
    expect(parseStoredColors(null)).toEqual(new Map());
  });
});

describe('UT-833 parseStoredColors は形の合わない項だけを捨てて残りを小文字で読み、storedColorsText は version 1 の形で書いて読み戻すと同じ対応になる', () => {
  it('UT-833 1〜3', () => {
    const a = JSON.stringify({ version: 1, colors: { A: '#D55E00', B: '#xyz', C: 5, D: null, E: '#009e73', F: {}, G: '#fff' } });
    expect(parseStoredColors(a)).toEqual(new Map([['A', '#d55e00'], ['E', '#009e73']]));
    const map = new Map([['ds_a', '#abcdef'], ['gone', '#123456']]);
    const text = storedColorsText(map);
    expect(JSON.parse(text)).toEqual({ version: 1, colors: { ds_a: '#abcdef', gone: '#123456' } });
    expect(parseStoredColors(text)).toEqual(map);
  });
});

describe('UT-834 resolveDatasetColors はデータセットの位置ごとに、フォルダ名で覚えた色があればそれ、無ければ位置の既定の色を返す', () => {
  const datasets = Array.from({ length: 12 }, (_, i) => ({ position: i, folder: `f${String(i).padStart(2, '0')}` }));
  it('UT-834 1. a 覚えた色', () => {
    const table = resolveDatasetColors(datasets, new Map([['f01', '#123456'], ['f11', '#abcdef'], ['gone', '#654321']]));
    expect(table).toEqual(new Map([[0, K[0]], [1, '#123456'], [2, K[2]], [3, K[3]], [4, K[4]], [5, K[5]], [6, K[6]], [7, K[7]], [8, K[8]], [9, K[9]], [10, K[0]], [11, '#abcdef']]));
    // 表から引くときは、表に無い位置(要約の外)を既定の色で描く(詳細設計 §5.33 の境界)。
    expect([colorOfDataset(table, 11), colorOfDataset(table, 13)]).toEqual(['#abcdef', K[3]]);
  });
  it('UT-834 2. b 空', () => {
    const table = resolveDatasetColors(datasets, new Map());
    expect(table).toEqual(new Map([...K.map((c, i) => [i, c] as [number, string]), [10, K[0]!], [11, K[1]!]]));
  });
});

/** UT-835 の shown(この順。名前は桁をそろえない)。 */
const p = (dataset: number, index: number) => ({ key: `${dataset}/${index}`, dataset, index });
const SHOWN = [p(2, 7), p(0, 100), p(1, 3), p(0, 20), p(2, 1), p(0, 5)];
const keys = (list: readonly { key: string }[]) => list.map((x) => x.key);

describe('UT-835 numberedLabels は渡されたマーカーの地点のうち「#」が ON のデータセットの地点だけを、データセットの位置 → 番号の順に並べ、カーソルを載せた地点を末尾へ移す', () => {
  it('UT-835 1〜3', () => {
    const a = keys(numberedLabels(SHOWN, new Set([0, 2]), null));
    expect(a).toEqual(['0/5', '0/20', '0/100', '2/1', '2/7']);
    expect(keys(numberedLabels(SHOWN, new Set([0, 2]), '0/20'))).toEqual(['0/5', '0/100', '2/1', '2/7', '0/20']);
    expect(keys(numberedLabels(SHOWN, new Set([0, 2]), '1/3'))).toEqual(a);
    expect(keys(numberedLabels(SHOWN, new Set([0, 2]), '0/99'))).toEqual(a);
    expect(keys(numberedLabels(SHOWN, new Set([0, 2, 7]), null))).toEqual(a);
    expect(numberedLabels(SHOWN, new Set(), null)).toEqual([]);
    expect(numberedLabels(SHOWN.filter((x) => x.key !== '1/3'), new Set([1]), null)).toEqual([]);
  });
});

describe('UT-W291 numberedLabels はカーソルの地点が結果の末尾ちょうどにあるときも 1 度だけ置き、shown が空なら hover によらず空を返す', () => {
  it('UT-W291 1〜3', () => {
    expect(keys(numberedLabels(SHOWN, new Set([0, 2]), '2/7'))).toEqual(['0/5', '0/20', '0/100', '2/1', '2/7']);
    expect(keys(numberedLabels(SHOWN, new Set([0]), '0/5'))).toEqual(['0/20', '0/100', '0/5']);
    expect(numberedLabels([], new Set([0]), '0/5')).toEqual([]);
  });
});
