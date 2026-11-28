// pano-nvr-index.ts(詳細設計 §43.4.1。単体試験仕様 test-unit/pano-fast.yml)。末尾の目次・段の範囲・切り分け・段の選びの純関数。
import { describe, expect, it } from 'vitest';
import { NVR_HEAD_GUESS_BYTES, NVR_TAIL_BYTES, levelFor, levelRange, parseNvrIndex, sliceRange, splitLevel, tailRange } from '../../../src/main/viewer/pano-nvr-index.ts';
import { headerEntries, makeNvr } from '../ai/pano-fixtures.ts';

const entriesOf = (format: 'equirect' | 'cubemap'): Uint8Array[] => headerEntries(format, format === 'equirect' ? [128, 256, 512, 1024] : [64, 128, 256, 512]);
const tailOf = (nvr: Uint8Array): Uint8Array => nvr.subarray(tailRange(nvr.byteLength).offset);

describe('UT-5500 定数と tailRange は末尾 2 KiB(小さいファイルは全体)を指す', () => {
  it('2,048・65,536、大きいファイル・小さいファイル・0', () => {
    expect(NVR_TAIL_BYTES).toBe(2048);
    expect(NVR_HEAD_GUESS_BYTES).toBe(65536);
    expect(tailRange(3_480_076)).toEqual({ offset: 3_480_076 - 2048, length: 2048 });
    expect(tailRange(1000)).toEqual({ offset: 0, length: 1000 });
    expect(tailRange(0)).toEqual({ offset: 0, length: 0 });
  });
});

describe('UT-5501 parseNvrIndex は末尾だけからエントリの位置と大きさを求める', () => {
  it('a 正距円筒 160・キューブ 240 の型と位置(全体と同じ)', () => {
    for (const format of ['equirect', 'cubemap'] as const) {
      const entries = entriesOf(format);
      const nvr = makeNvr(entries);
      const index = parseNvrIndex(tailOf(nvr), nvr.byteLength)!;
      expect(index.format).toBe(format);
      expect(index.fileSize).toBe(nvr.byteLength);
      expect(index.sizes).toEqual(entries.map((e) => e.byteLength));
      expect(index.offsets[0]).toBe(4);
      for (const [i, e] of entries.entries()) expect([...nvr.subarray(index.offsets[i]!, index.offsets[i]! + e.byteLength)]).toEqual([...e]);
      expect(parseNvrIndex(nvr, nvr.byteLength)).toEqual(index);
    }
  });
  it('b 形の違いは null(短い全長・短い末尾・RVN でない・件数の違い・サイズ表が末尾に収まらない・合計の違い・安全でない全長)', () => {
    const nvr = makeNvr(entriesOf('equirect'));
    const tail = tailOf(nvr);
    expect(parseNvrIndex(tail, 45)).toBeNull();
    expect(parseNvrIndex(tail.subarray(tail.byteLength - 41), nvr.byteLength)).toBeNull();
    const broken = tail.slice();
    broken[broken.byteLength - 1] = 0;
    expect(parseNvrIndex(broken, nvr.byteLength)).toBeNull();
    const other = makeNvr(Array.from({ length: 10 }, () => Uint8Array.of(1)));
    expect(parseNvrIndex(other, other.byteLength)).toBeNull();
    expect(parseNvrIndex(tail.subarray(tail.byteLength - 100), nvr.byteLength)).toBeNull();
    expect(parseNvrIndex(tail, nvr.byteLength + 1)).toBeNull();
    expect(parseNvrIndex(tail, Number.NaN)).toBeNull();
    expect(parseNvrIndex(nvr.subarray(0, 46), 40)).toBeNull();
  });
});

describe('UT-5502 levelRange・splitLevel・sliceRange は段の連続した範囲を切り分ける', () => {
  it('段 0〜4 の範囲・切り分け・長さの違い・含む / 含まない', () => {
    const entries = entriesOf('equirect');
    const nvr = makeNvr(entries);
    const index = parseNvrIndex(tailOf(nvr), nvr.byteLength)!;
    for (let level = 0; level <= 4; level++) {
      const r = levelRange(index, level);
      expect(r.offset).toBe(index.offsets[level * 32]);
      expect(r.length).toBe(entries.slice(level * 32, level * 32 + 32).reduce((n, e) => n + e.byteLength, 0));
      const bytes = sliceRange({ offset: 0, bytes: nvr }, r)!;
      const tiles = splitLevel(index, level, bytes)!;
      expect(tiles.map((t) => [...t])).toEqual(entries.slice(level * 32, level * 32 + 32).map((e) => [...e]));
      expect(splitLevel(index, level, bytes.subarray(1))).toBeNull();
    }
    expect(sliceRange({ offset: 10, bytes: new Uint8Array(5) }, { offset: 11, length: 4 })?.byteLength).toBe(4);
    expect(sliceRange({ offset: 10, bytes: new Uint8Array(5) }, { offset: 9, length: 2 })).toBeNull();
    expect(sliceRange({ offset: 10, bytes: new Uint8Array(5) }, { offset: 12, length: 4 })).toBeNull();
    const cube = makeNvr(entriesOf('cubemap'));
    const ci = parseNvrIndex(tailOf(cube), cube.byteLength)!;
    expect(levelRange(ci, 1).offset).toBe(ci.offsets[48]);
  });
});

describe('UT-5503 levelFor は段 0 の横から 2 倍ずつとみなして下限を満たす最も浅い段を選ぶ', () => {
  it('kke の 128 px・偽の 512 px・キューブ(横 = 8 × タイルの幅)・どれも満たさない', () => {
    expect([1024, 2048, 4096].map((w) => levelFor('equirect', 128, w))).toEqual([0, 1, 2]);
    expect([1024, 2048, 4096].map((w) => levelFor('equirect', 512, w))).toEqual([0, 0, 0]);
    expect(levelFor('cubemap', 64, 2048)).toBe(2);
    expect(levelFor('equirect', 16, 1_000_000)).toBe(3);
  });
});
