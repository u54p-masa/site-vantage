// mark-occlusion.ts(詳細設計 §21.4.16、機能設計 §20.5.12。単体試験仕様 test-unit/pano-marks.yml)。
import { describe, expect, it } from 'vitest';
import { MARK_OCCLUDE_BIAS_M, PANO_MODEL_OCCLUDE_BIAS_M, depthMeters, depthToward, hiddenByDepth } from '../../../src/renderer/view/mark-occlusion.ts';
import { equirectPosition } from '../../../src/shared/pano-geometry.ts';

/** 8 × 4 の奥行きの画像。全部 v mm、(x, y) の 1 画素だけ w mm。 */
function depth(v: number, at?: { x: number; y: number; w: number }) {
  const mm = new Uint16Array(32).fill(v);
  if (at !== undefined) mm[at.y * 8 + at.x] = at.w;
  return { width: 8, height: 4, mm };
}
const I = [1, 0, 0, 0] as const;

describe('UT-4335 depthToward はパノラマの局所の向きへ戻した方向の画素の距離(m)、値なし・同じ位置は null', () => {
  it('a 向きなし・b z まわり 90° の回転・c 値なし・d 同じ位置', () => {
    // 局所の +x は経度 0 で x = W/2。緯度 0 は y = H/2。
    const [px, py] = equirectPosition(8, 4, [1, 0, 0]);
    expect([Math.floor(px), Math.floor(py)]).toEqual([4, 2]);
    expect(depthToward(depth(5000, { x: 4, y: 2, w: 2500 }), I, [0, 0, 0], [3, 0, 0])).toBe(2.5);
    // サイトの +y は、z まわり 90° 回したパノラマ(局所 +x → サイト +y)の局所 +x。
    const q = [Math.SQRT1_2, 0, 0, Math.SQRT1_2] as const;
    expect(depthToward(depth(5000, { x: 4, y: 2, w: 1200 }), q, [10, 10, 0], [10, 13, 0])).toBe(1.2);
    expect(depthToward(depth(0), I, [0, 0, 0], [3, 0, 0])).toBeNull();
    expect(depthToward(depth(1000), I, [1, 2, 3], [1, 2, 3])).toBeNull();
  });
});

describe('UT-4336 hiddenByDepth は物が印より 0.3 m を超えて手前なら隠れ、ちょうどは隠れず、物が無ければ隠れない', () => {
  it('奥行き 2.0・2.7・2.699 m・値なし', () => {
    expect(MARK_OCCLUDE_BIAS_M).toBe(0.3);
    const d = (mm: number) => depth(mm);
    expect(hiddenByDepth(d(2000), I, [0, 0, 0], [3, 0, 0])).toBe(true);
    expect(hiddenByDepth(d(2700), I, [0, 0, 0], [3, 0, 0])).toBe(false);
    expect(hiddenByDepth(d(2699), I, [0, 0, 0], [3, 0, 0])).toBe(true);
    expect(hiddenByDepth(d(0), I, [0, 0, 0], [3, 0, 0])).toBe(false);
  });
});

describe('UT-4341 depthMeters は奥行きの画像の mm を同じ並びの m にし、値なし(0)は 0 のまま', () => {
  it('3 × 2 の mm を同じ添字の m にする', () => {
    const out = depthMeters({ mm: Uint16Array.from([0, 1, 1000, 2500, 65535, 0]) });
    expect(out).toBeInstanceOf(Float32Array);
    expect(out.length).toBe(6);
    expect(Array.from(out)).toEqual([0, Math.fround(0.001), 1, 2.5, Math.fround(65.535), 0]);
  });
});

describe('UT-4353 3D モデルの寄せ PANO_MODEL_OCCLUDE_BIAS_M は 0.1 m で、hiddenByDepth に渡すと物が 0.1 m を超えて手前なら隠れ、ちょうどは隠れない', () => {
  it('奥行き 2.9・2.899・2.8 m(点は 3 m)と値なし、既定の寄せとの違い', () => {
    expect(PANO_MODEL_OCCLUDE_BIAS_M).toBe(0.1);
    const d = (mm: number) => depth(mm);
    expect(hiddenByDepth(d(2900), I, [0, 0, 0], [3, 0, 0], PANO_MODEL_OCCLUDE_BIAS_M)).toBe(false);
    expect(hiddenByDepth(d(2899), I, [0, 0, 0], [3, 0, 0], PANO_MODEL_OCCLUDE_BIAS_M)).toBe(true);
    expect(hiddenByDepth(d(2800), I, [0, 0, 0], [3, 0, 0], PANO_MODEL_OCCLUDE_BIAS_M)).toBe(true);
    expect(hiddenByDepth(d(0), I, [0, 0, 0], [3, 0, 0], PANO_MODEL_OCCLUDE_BIAS_M)).toBe(false);
    // 既定の寄せ(0.3 m)では 2.8 m の物は隠さない。
    expect(hiddenByDepth(d(2800), I, [0, 0, 0], [3, 0, 0])).toBe(false);
  });
});
