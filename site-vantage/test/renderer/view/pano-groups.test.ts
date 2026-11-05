// pano-groups.ts(詳細設計 §21.4.13、機能設計 §20.5.9。単体試験仕様 test-unit/pano-map.yml)。式と値は mmview2 の高さ別表示の
// pano-height.service.ts の buildGroups と height-markers.service.ts の pickPriorityPano・showSubMarkersFor・createSubMarkerLine。
import { describe, expect, it } from 'vitest';
import { GROUPING_RADIUS_M, PANO_CLIP_M, type MarkPano, buildPanoGroups, clipGroups, groupHas, lineSpan, pickMark, priorityPano, subAngle, subCenter, subEntries, subLayout } from '../../../src/renderer/view/pano-groups.ts';

const pano = (imageId: number, x: number, y: number, z: number, band: MarkPano['band']): MarkPano => ({ imageId, camera: [x, y, z], floorZ: 0, band });

describe('UT-4300 buildPanoGroups は水平に 0.3 m 以内のパノラマを帯ごとに 1 枚まで貪欲にまとめる', () => {
  it('a 3 つの帯・b 同じ帯は別のグループ・c 距離ちょうどは入る・d 遠いもの・e 空', () => {
    expect(GROUPING_RADIUS_M).toBe(0.3);
    const a = buildPanoGroups([pano(1, 0, 0, 1.6, 'medium'), pano(2, 0.1, 0, 1.2, 'low'), pano(3, 0, 0.2, 2.1, 'high')]);
    expect(a).toHaveLength(1);
    expect(a[0]!.base.imageId).toBe(1);
    expect([a[0]!.low?.imageId, a[0]!.medium?.imageId, a[0]!.high?.imageId]).toEqual([2, 1, 3]);
    const b = buildPanoGroups([pano(1, 0, 0, 1.6, 'medium'), pano(2, 0.1, 0, 1.6, 'medium')]);
    expect(b.map((g) => g.base.imageId)).toEqual([1, 2]);
    const c = buildPanoGroups([pano(1, 0, 0, 1.6, 'medium'), pano(2, 0.3, 0, 1.2, 'low')], 0.3);
    expect(c).toHaveLength(1);
    const d = buildPanoGroups([pano(1, 0, 0, 1.6, 'medium'), pano(2, 0.31, 0, 1.2, 'low')]);
    expect(d).toHaveLength(2);
    expect(buildPanoGroups([])).toEqual([]);
  });
});

describe('UT-4301 priorityPano は 中 > 高 > 低、subEntries は 高 → 中 → 低 の在る帯だけ、groupHas は帯のどれか', () => {
  it('a・b・c', () => {
    const l = pano(1, 0, 0, 1.2, 'low');
    const m = pano(2, 0, 0, 1.6, 'medium');
    const h = pano(3, 0, 0, 2.1, 'high');
    expect(priorityPano({ base: l, low: l, medium: m, high: h }).imageId).toBe(2);
    expect(priorityPano({ base: l, low: l, high: h }).imageId).toBe(3);
    expect(priorityPano({ base: l, low: l }).imageId).toBe(1);
    expect(priorityPano({ base: l }).imageId).toBe(1);
    expect(subEntries({ base: l, low: l, medium: m, high: h }).map((p) => p.imageId)).toEqual([3, 2, 1]);
    expect(subEntries({ base: l, low: l, high: h }).map((p) => p.imageId)).toEqual([3, 1]);
    expect(groupHas({ base: l, low: l, high: h }, 3)).toBe(true);
    expect(groupHas({ base: l, low: l, high: h }, 2)).toBe(false);
  });
});

describe('UT-4302 clipGroups は base の撮影位置が 3 次元で 100 m 以内のグループだけ残す', () => {
  it('ちょうど 100 m は残し、超えると外す', () => {
    expect(PANO_CLIP_M).toBe(100);
    const g = (id: number, x: number, z = 0) => ({ base: pano(id, x, 0, z, 'medium') });
    expect(clipGroups([g(1, 100), g(2, 100.01), g(3, 60, 80), g(4, 60, 80.1)], [0, 0, 0]).map((x) => x.base.imageId)).toEqual([1, 3]);
  });
});

describe('UT-4303 subLayout は mmview2 の showSubMarkersFor と同じ寸法、subAngle・subCenter は +y の側の扇', () => {
  it('a n = 1・2・3・4・b 角度と中心', () => {
    const one = subLayout(1, 0.4);
    expect(one.radius).toBeCloseTo(0.072, 9);
    expect(one.thickness).toBeCloseTo(0.008, 9);
    expect(one.orbit).toBeCloseTo(0.4 - 0.072 - 0.04, 9);
    expect(one.lift).toBeCloseTo(0.01 + 0.004 + 0.0016, 9);
    expect(one.iconSize).toBeCloseTo(0.072 * 1.6, 9);
    expect(one.sphereRadius).toBeCloseTo(0.144, 9);
    expect(one.lineRadius).toBeCloseTo(0.072 * 0.08, 9);
    expect(subLayout(2, 0.4).radius).toBeCloseTo(0.072, 9);
    const three = subLayout(3, 0.4);
    expect(three.radius).toBeCloseTo(0.064, 9);
    expect(subLayout(4, 0.4).radius).toBeCloseTo(0.056, 9);
    // 小さい円盤: 厚みは下限 0.0035、内寄せは r × 0.6、軌道は 0 で止める。
    const tiny = subLayout(1, 0.01);
    expect(tiny.thickness).toBe(0.0035);
    expect(subLayout(1, 0.4).thickness).toBe(0.008);
    expect(subLayout(3, 0.1).orbit).toBeCloseTo(0.1 - 0.016 - 0.0096, 9);
    expect(subLayout(1, 0).orbit).toBe(0);
    expect(subAngle(0, 1)).toBeCloseTo(Math.PI / 2, 9);
    expect(subAngle(0, 3)).toBeCloseTo(Math.PI / 2 - Math.PI / 3, 9);
    expect(subAngle(2, 3)).toBeCloseTo(Math.PI / 2 + Math.PI / 3, 9);
    const [x, y] = subCenter(10, 20, 0.2, Math.PI / 2);
    expect(x).toBeCloseTo(10, 9);
    expect(y).toBeCloseTo(20.2, 9);
  });
});

describe('UT-4304 lineSpan は撮影位置の球の表面から円盤の面まで、短すぎれば 0.0001 m を保つ', () => {
  it('a 下へ・b 上へ・c 球の中に面・d 同じ高さ', () => {
    expect(lineSpan(1.6, 0.01, 0.144)).toEqual({ from: 1.6 - 0.144, to: 0.01 });
    expect(lineSpan(-1, 0.01, 0.1)).toEqual({ from: -0.9, to: 0.01 });
    const c = lineSpan(0.05, 0.01, 0.144);
    expect(c.to).toBe(0.01);
    expect(Math.abs(c.to - c.from)).toBeCloseTo(0.0001, 9);
    const d = lineSpan(0.01, 0.01, 0.144);
    expect(Math.abs(d.to - d.from)).toBeCloseTo(0.0001, 9);
  });
});

describe('UT-4305 pickMark はサブマーカーを先に、無ければグループの円盤のうち最も手前', () => {
  it('a サブ・b グループ・c 無し', () => {
    const subs = [{ imageId: 7, x: 100, y: 90, r: 5, depth: 4 }];
    const groups = [
      { imageId: 1, x: 100, y: 100, r: 20, depth: 5 },
      { imageId: 2, x: 104, y: 100, r: 20, depth: 3 },
    ];
    expect(pickMark(subs, groups, 100, 91)).toEqual({ kind: 'sub', imageId: 7 });
    expect(pickMark(subs, groups, 100, 100)).toEqual({ kind: 'group', imageId: 2 });
    expect(pickMark([], groups, 200, 200)).toBeNull();
  });
});
