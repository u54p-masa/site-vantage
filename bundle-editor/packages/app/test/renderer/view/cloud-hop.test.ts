// renderer/view/cloud-hop.ts(詳細設計 §4.35。test-unit/app-cloud-camera.yml の UT-797・UT-798)。
// 矢印キーの候補の絞り込み(移れる地点・選んだ階)は呼び手が shared/floors.ts の cloudMarkerPoints で行い、arrowNeighbor は渡された候補から選ぶだけ。
import { describe, expect, it } from 'vitest';
import { cloudMarkerPoints } from '../../../src/shared/floors.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import { arrowNeighbor, dblclickTarget } from '../../../src/renderer/view/cloud-hop.ts';

interface P {
  readonly key: string;
  readonly position: Vec3;
  readonly footprint: Vec3;
  readonly hidden: boolean;
  readonly hasNvr: boolean;
  readonly floor: number | null;
}
const p = (key: string, x: number, y: number, extra: Partial<P> = {}): P => ({ key, position: [x, y, 1.5], footprint: [x, y, 0], hidden: false, hasNvr: true, floor: 0, ...extra });

describe('UT-797 矢印キーの隣は、移れる・選んだ階の・水平 0.3 m 以上の地点のうち、矢印の向きから ±45° で最も近いもので、同じ距離なら一覧の順で先', () => {
  const list = [
    p('H', 1, 0, { hidden: true }),
    p('B', 0.29, 0),
    p('P', 1.5, 0, { floor: 1 }),
    p('C', 2, 2),
    p('A', 3, 0),
    p('D', 0, 1),
    p('E', -2, 0.1),
    p('E2', -2, -0.1),
    p('N', 0, -1, { hasNvr: false }),
    p('K', 2, -2.03),
    p('G', 0, -4),
  ];
  const cam: Vec3 = [0, 0, 1.5];
  const hop = (points: readonly P[], selected: number | null, arrow: 'ArrowUp' | 'ArrowLeft' | 'ArrowDown' | 'ArrowRight'): string | null =>
    arrowNeighbor(cam, 0, arrow, cloudMarkerPoints(points, selected))?.key ?? null;

  it('UT-797 1. a 選択 F1 で 4 方向', () => {
    expect((['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] as const).map((a) => hop(list, 0, a))).toEqual(['C', 'D', 'E', 'K']);
  });

  it('UT-797 2. b 全階・c 0.3 m ちょうど・d 同じ距離は一覧の順', () => {
    expect(hop(list, null, 'ArrowUp')).toBe('P');
    expect(hop([...list, p('Q', 0.3, 0)], 0, 'ArrowUp')).toBe('Q');
    const swapped = list.filter((x) => x.key !== 'E2');
    swapped.splice(swapped.findIndex((x) => x.key === 'E'), 0, p('E2', -2, -0.1));
    expect(hop(swapped, 0, 'ArrowDown')).toBe('E2');
  });

  it('UT-797 3. e 候補が無い', () => {
    const few = [list[0]!, list[1]!];
    expect((['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] as const).map((a) => hop(few, 0, a))).toEqual([null, null, null, null]);
  });
});

describe('UT-798 ダブルクリックの移動先は点の高さの階の移れる地点のうち footprint が水平に最も近い地点', () => {
  it('UT-798 1', () => {
    const floors = [{ zMin: 0, zMax: 3 }, { zMin: 3, zMax: 6 }, { zMin: 6, zMax: 9 }];
    const at = (key: string, fp: Vec3, extra: Partial<P> = {}): P => ({ key, position: fp, footprint: fp, hidden: false, hasNvr: true, floor: fp[2] >= 3 ? 1 : 0, ...extra });
    const list = [at('A', [0, 0, 0]), at('B', [4, 3, 0]), at('C', [5, 0, 0], { hidden: true }), at('D', [5, 0, 3])];
    const pts: Vec3[] = [[5, 0, 1], [5, 0, 4], [5, 0, 3], [5, 0, 2.999], [0, 0, 7]];
    expect(pts.map((pt) => dblclickTarget(pt, floors, list)?.key ?? null)).toEqual(['B', 'D', 'D', 'B', null]);
    expect(dblclickTarget([5, 0, 1], [], list.map((x) => ({ ...x, floor: null })))?.key).toBe('D');
    // 先に近い地点があれば、後の遠い地点に替えない。
    expect(dblclickTarget([0, 0, 1], floors, list)?.key).toBe('A');
  });
});
