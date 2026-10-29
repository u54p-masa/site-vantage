// nvr のエントリの割り当て(詳細設計 §2.3・§4.4。単体試験仕様 test-unit/nvr.yml UT-52・UT-53)。
import { describe, expect, it } from 'vitest';
import { CUBE_FACES, indexOfSlot, isNvrFormat, NVR_ENTRY_COUNT, slotOf, type NvrFormat, type NvrSlot } from '../src/nvr/layout.ts';

/** 位置の組を比べやすい文字列にする。 */
function key(slot: NvrSlot): string {
  return `${slot.type}/${slot.level}/${slot.face}/${slot.row}/${slot.col}`;
}

/** 全件で 位置 → k が元に戻り、位置の組が重複しないことを確かめる。 */
function expectBijective(format: NvrFormat): void {
  const seen = new Set<string>();
  for (let k = 0; k < NVR_ENTRY_COUNT[format]; k++) {
    const slot = slotOf(format, k);
    expect(indexOfSlot(format, slot)).toBe(k);
    seen.add(key(slot));
  }
  expect(seen.size).toBe(NVR_ENTRY_COUNT[format]);
}

describe('UT-52 正距円筒の割り当て', () => {
  it('UT-52 画像は段 = k ÷ 32、行 = (k mod 32) ÷ 8、列 = k mod 8', () => {
    const img = (level: number, row: number, col: number): NvrSlot => ({ type: 'image', level, face: null, row, col });
    expect(slotOf('equirect', 0)).toEqual(img(0, 0, 0));
    expect(slotOf('equirect', 7)).toEqual(img(0, 0, 7));
    expect(slotOf('equirect', 8)).toEqual(img(0, 1, 0));
    expect(slotOf('equirect', 31)).toEqual(img(0, 3, 7));
    expect(slotOf('equirect', 32)).toEqual(img(1, 0, 0));
    expect(slotOf('equirect', 127)).toEqual(img(3, 3, 7));
  });

  it('UT-52 深度は k ≥ 128 で段が null', () => {
    const depth = (row: number, col: number): NvrSlot => ({ type: 'depth', level: null, face: null, row, col });
    expect(slotOf('equirect', 128)).toEqual(depth(0, 0));
    expect(slotOf('equirect', 135)).toEqual(depth(0, 7));
    expect(slotOf('equirect', 159)).toEqual(depth(3, 7));
  });

  it('UT-52 160 件の全件で 位置 → k が元に戻り、位置の組が重複しない', () => {
    expectBijective('equirect');
  });
});

describe('UT-53 キューブの割り当て', () => {
  it('UT-53 画像は段 = k ÷ 48、面 = (k mod 48) ÷ 8、面の中は列 = i mod 2・行 = i ÷ 2', () => {
    const img = (level: number, face: number, row: number, col: number): NvrSlot => ({ type: 'image', level, face, row, col });
    expect(slotOf('cubemap', 0)).toEqual(img(0, 0, 0, 0));
    expect(slotOf('cubemap', 1)).toEqual(img(0, 0, 0, 1));
    expect(slotOf('cubemap', 2)).toEqual(img(0, 0, 1, 0));
    expect(slotOf('cubemap', 7)).toEqual(img(0, 0, 3, 1));
    expect(slotOf('cubemap', 8)).toEqual(img(0, 1, 0, 0));
    expect(slotOf('cubemap', 47)).toEqual(img(0, 5, 3, 1));
    expect(slotOf('cubemap', 48)).toEqual(img(1, 0, 0, 0));
    expect(slotOf('cubemap', 191)).toEqual(img(3, 5, 3, 1));
    expect(CUBE_FACES[0]).toBe('front');
    expect(CUBE_FACES[1]).toBe('back');
    expect(CUBE_FACES[5]).toBe('down');
  });

  it('UT-53 深度は k ≥ 192 で段が null', () => {
    expect(slotOf('cubemap', 192)).toEqual({ type: 'depth', level: null, face: 0, row: 0, col: 0 });
    expect(slotOf('cubemap', 239)).toEqual({ type: 'depth', level: null, face: 5, row: 3, col: 1 });
  });

  it('UT-53 240 件の全件で 位置 → k が元に戻り、位置の組が重複しない', () => {
    expectBijective('cubemap');
  });
});

describe('UT-52・UT-53 範囲外と型の判定', () => {
  it('UT-52 範囲外の k は RangeError', () => {
    expect(() => slotOf('equirect', -1)).toThrow(RangeError);
    expect(() => slotOf('equirect', 160)).toThrow(RangeError);
    expect(() => slotOf('cubemap', 240)).toThrow(RangeError);
    expect(() => slotOf('cubemap', 1.5)).toThrow(RangeError);
  });

  it('UT-53 その型に無い位置は RangeError', () => {
    const bad: NvrSlot[] = [
      { type: 'image', level: 0, face: 0, row: 0, col: 0 }, // 正距円筒に面がある
      { type: 'image', level: null, face: null, row: 0, col: 0 }, // 画像に段が無い
      { type: 'image', level: 4, face: null, row: 0, col: 0 },
      { type: 'image', level: 0, face: null, row: 0, col: 8 },
      { type: 'depth', level: 0, face: null, row: 0, col: 0 }, // 深度に段がある
    ];
    for (const slot of bad) expect(() => indexOfSlot('equirect', slot)).toThrow(RangeError);
    const badCube: NvrSlot[] = [
      { type: 'image', level: 0, face: null, row: 0, col: 0 }, // キューブに面が無い
      { type: 'image', level: null, face: 0, row: 0, col: 0 }, // 画像に段が無い
      { type: 'image', level: 0, face: 6, row: 0, col: 0 },
      { type: 'image', level: 0, face: 0, row: 0, col: 2 },
      { type: 'depth', level: null, face: 0, row: 4, col: 0 },
    ];
    for (const slot of badCube) expect(() => indexOfSlot('cubemap', slot)).toThrow(RangeError);
  });

  it('UT-52 既知の型の文字列だけを型として認める', () => {
    expect(isNvrFormat('equirect')).toBe(true);
    expect(isNvrFormat('cubemap')).toBe(true);
    expect(isNvrFormat('fisheye')).toBe(false);
  });
});
