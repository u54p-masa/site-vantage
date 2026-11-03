// plate-pick.ts(詳細設計 §16.11.4、機能設計 §15.11.5)。押した印の判定と押下の移動の閾値。
import { describe, expect, it } from 'vitest';
import { PLATE_MARKER_MIN_PX, isPlateTap, pickPlate, withMinSize, type ScreenPlate } from '../../../src/renderer/view/plate-pick.ts';

/** 中心 (cx, cy)・幅 w・高さ h の四角。 */
const rect = (id: string, cx: number, cy: number, w: number, h: number, depth: number): ScreenPlate => ({ id, x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2, depth });

describe('UT-1948 pickPlate は 10 px の下限を当てた四角のうち最も手前を選び、3 px を超えて動いたら選ばない', () => {
  it('a 4 × 4 px の四角の中心から 4.9 px は選び、5.1 px は選ばない', () => {
    const plates = [rect('a', 100, 100, 4, 4, 1)];
    expect(pickPlate(plates, 104.9, 100)).toBe('a');
    expect(pickPlate(plates, 105.1, 100)).toBeNull();
    expect(pickPlate(plates, 100, 94.9)).toBeNull();
    expect(pickPlate(plates, 100, 95.1)).toBe('a');
  });

  it('b 重なる 2 つの四角は深さの小さい(0.3)ほう', () => {
    expect(pickPlate([rect('far', 50, 50, 40, 40, 0.6), rect('near', 55, 55, 40, 40, 0.3)], 52, 52)).toBe('near');
    expect(pickPlate([rect('near', 55, 55, 40, 40, 0.3), rect('far', 50, 50, 40, 40, 0.6)], 52, 52)).toBe('near');
    // 深さが等しければ列の先。
    expect(pickPlate([rect('first', 50, 50, 40, 40, 0.5), rect('second', 50, 50, 40, 40, 0.5)], 50, 50)).toBe('first');
  });

  it('c 押してから 3 px 動いて離すと選び、3.1 px では選ばない', () => {
    expect(isPlateTap(3)).toBe(true);
    expect(isPlateTap(3.1)).toBe(false);
  });
});

describe('UT-W1064 plate-pick.ts の分岐', () => {
  it('四角の無い印は何も選ばず、10 px 以上の四角は広げない', () => {
    expect(pickPlate([], 0, 0)).toBeNull();
    const big = rect('b', 0, 0, 30, 20, 1);
    expect(withMinSize(big)).toEqual(big);
    const small = withMinSize(rect('s', 0, 0, 2, 30, 1));
    expect(small.x1 - small.x0).toBe(PLATE_MARKER_MIN_PX);
    expect(small.y1 - small.y0).toBe(30);
  });
});
