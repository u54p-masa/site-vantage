// pano-pick.ts の pickMarker(詳細設計 §15.10.4)。
import { describe, expect, it } from 'vitest';
import { isMarkerTap, pickMarker, PANO_PICK_RADIUS_PX, type ScreenMarker } from '../../../src/renderer/view/pano-pick.ts';

const MARKERS: ScreenMarker[] = [
  { imageId: 1, x: 100, y: 100, depth: 0.5 },
  { imageId: 2, x: 103, y: 100, depth: 0.3 },
];

describe('UT-1793 押した印は 7 px 以内の最も手前で、3 px を超えて動いたら選びを変えない', () => {
  it('a (100, 100) は深さ 0.3 の印', () => {
    expect(pickMarker(MARKERS, 100, 100)).toBe(2);
  });

  it('b (110, 100) は深さ 0.3 の印(7 px ちょうど)', () => {
    expect(PANO_PICK_RADIUS_PX).toBe(7);
    expect(pickMarker(MARKERS, 110, 100)).toBe(2);
  });

  it('c (111, 100) は無し', () => {
    expect(pickMarker(MARKERS, 111, 100)).toBeNull();
  });

  it('d 3 px の移動は選びを変え、e 3.1 px は変えない', () => {
    expect(isMarkerTap(3)).toBe(true);
    expect(isMarkerTap(3.1)).toBe(false);
  });
});
