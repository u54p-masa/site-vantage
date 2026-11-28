// map-gizmo.ts(詳細設計 §71.2。単体試験仕様 test-unit/map-gizmo.yml の UT-9181〜UT-9187)。
// 写しは 1 m = 40 px で y を反す(地図と同じく y が下向き)素朴な写像と、それを画面で 90° 回したものを渡す。期待値は手で決めた px と角。
import { describe, expect, it } from 'vitest';
import {
  MAP_GIZMO_ARC_SEGMENTS,
  MAP_GIZMO_SITE_AXES,
  MAP_GIZMO_STYLE,
  type MapGizmoSpec,
  drawMapGizmo,
  layoutMapGizmo,
  mapGizmoAxes,
  mapGizmoColor,
  mapGizmoHighlight,
  mapGizmoMove,
  mapGizmoTurnDeg,
  pickMapGizmo,
} from '../../../src/renderer/view/map-gizmo.ts';

const toScreen = (x: number, y: number): readonly [number, number] => [100 + x * 40, 100 - y * 40];
/** 地図を 90° 回した写し(サイトの +x が画面の上、+y が画面の左)。 */
const turned = (x: number, y: number): readonly [number, number] => [100 - y * 40, 100 - x * 40];
const close = (a: readonly number[], b: readonly number[], d = 6): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, d));
const spec = (o: Partial<MapGizmoSpec> = {}): MapGizmoSpec => ({ origin: [0, 0], axes: MAP_GIZMO_SITE_AXES, translate: true, rotate: true, ...o });

describe('UT-9181 軸: 局所の X・Y の列を上から見た単位ベクトルにし、短い軸は null', () => {
  it('a. Z の軸のまわりに 30° 回した列はそのままの向き、長さ 1', () => {
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const a = mapGizmoAxes([c, s, 0], [-s, c, 0]);
    close(a.x!, [c, s]);
    close(a.y!, [-s, c]);
  });
  it('b. 傾けた列は水平の成分を伸ばし、上から見た長さが 0.1 未満なら null(ちょうど 0.1 は残す)', () => {
    const a = mapGizmoAxes([0.6, 0, 0.8], [0, 0.05, 0.99]);
    close(a.x!, [1, 0]);
    expect(a.y).toBeNull();
    expect(mapGizmoAxes([0.1, 0, 0.99], [0, 0, 1]).x).toEqual([1, 0]);
    expect(MAP_GIZMO_SITE_AXES).toEqual({ x: [1, 0], y: [0, 1] });
  });
});

describe('UT-9182 矢印: 原点から軸の画面の向きへ 72 px、出さない設定と null の軸は描かない', () => {
  it('a. サイト座標の軸は X が右、Y が上へ 72 px', () => {
    const l = layoutMapGizmo(spec({ origin: [1, 1] }), toScreen)!;
    expect(l.origin).toEqual([140, 60]);
    expect(l.arrows.map((a) => a.part)).toEqual(['x', 'y']);
    close(l.arrows[0]!.tip, [212, 60]);
    close(l.arrows[1]!.tip, [140, -12]);
    expect(MAP_GIZMO_STYLE.arrowPx).toBe(72);
  });
  it('b. 地図を 90° 回すと X は上、Y は左', () => {
    const l = layoutMapGizmo(spec(), turned)!;
    close(l.arrows[0]!.tip, [100, 28]);
    close(l.arrows[1]!.tip, [28, 100]);
  });
  it('c. translate が偽なら矢印は無く、null の軸は省く。見え方が潰れていれば null', () => {
    expect(layoutMapGizmo(spec({ translate: false }), toScreen)!.arrows).toEqual([]);
    expect(layoutMapGizmo(spec({ axes: { x: null, y: [0, 1] } }), toScreen)!.arrows.map((a) => a.part)).toEqual(['y']);
    expect(layoutMapGizmo(spec(), () => [5, 5])).toBeNull();
  });
});

describe('UT-9183 円弧: X の軸から反時計回りに 90°(第一象限)、半径 49 px、真ん中の矢じりは回転のプラスの向き', () => {
  it('a. サイト座標では右から上へ、25 点、真ん中は 45°、向きは左上', () => {
    const arc = layoutMapGizmo(spec(), toScreen)!.arc!;
    expect(MAP_GIZMO_STYLE.arcRadiusPx).toBe(49);
    expect(arc.points).toHaveLength(MAP_GIZMO_ARC_SEGMENTS + 1);
    close(arc.points[0]!, [149, 100]);
    close(arc.points[MAP_GIZMO_ARC_SEGMENTS]!, [100, 51]);
    const r = 49 / Math.SQRT2;
    close(arc.mid, [100 + r, 100 - r]);
    close(arc.tangent, [-Math.SQRT1_2, -Math.SQRT1_2]);
  });
  it('b. 地図を 90° 回しても X の軸(上)から Y の軸(左)へ', () => {
    const arc = layoutMapGizmo(spec(), turned)!.arc!;
    close(arc.points[0]!, [100, 51]);
    close(arc.points[MAP_GIZMO_ARC_SEGMENTS]!, [51, 100]);
  });
  it('c. X の軸が無ければ Y の軸の −90° から、どちらも無ければサイトの +X から。rotate が偽なら無い', () => {
    const onlyY = layoutMapGizmo(spec({ axes: { x: null, y: [-1, 0] } }), toScreen)!.arc!;
    close(onlyY.points[0]!, [100, 51]);
    close(onlyY.points[MAP_GIZMO_ARC_SEGMENTS]!, [51, 100]);
    const none = layoutMapGizmo(spec({ axes: { x: null, y: null } }), toScreen)!.arc!;
    close(none.points[0]!, [149, 100]);
    expect(layoutMapGizmo(spec({ rotate: false }), toScreen)!.arc).toBeNull();
  });
});

describe('UT-9184 当たり: 部品の線から 8 px 以内の最も近い部品、同じ距離なら円弧 → X → Y', () => {
  const l = layoutMapGizmo(spec(), toScreen)!;
  it('a. 矢印の軸・先、円弧の上は当たり、9 px 離れると外れ', () => {
    expect(pickMapGizmo(l, 160, 104)).toBe('x');
    expect(pickMapGizmo(l, 172, 100)).toBe('x');
    expect(pickMapGizmo(l, 97, 40)).toBe('y');
    const r = 49 / Math.SQRT2;
    expect(pickMapGizmo(l, 100 + r, 100 - r)).toBe('rz');
    expect(pickMapGizmo(l, 160, 109)).toBeNull();
    expect(pickMapGizmo(l, 60, 140)).toBeNull();
    expect(pickMapGizmo(null, 100, 100)).toBeNull();
  });
  it('b. 円弧と矢印が交わる点は円弧、原点は X(X と Y が同じ距離)', () => {
    expect(pickMapGizmo(l, 149, 100)).toBe('rz');
    expect(pickMapGizmo(l, 100, 100)).toBe('x');
    expect(pickMapGizmo(layoutMapGizmo(spec({ rotate: false }), toScreen)!, 149, 100)).toBe('x');
  });
});

describe('UT-9185 矢印のドラッグ: 差を軸の向きへ射影した量', () => {
  it('a. X の軸は x の差だけ、斜めの軸は射影', () => {
    expect(mapGizmoMove([1, 0], [1, 1], [3, 5])).toEqual([2, 0]);
    close(mapGizmoMove([Math.SQRT1_2, Math.SQRT1_2], [0, 0], [2, 0]), [1, 1]);
    expect(mapGizmoMove([0, 1], [0, 0], [4, -2])).toEqual([-0, -2]);
  });
});

describe('UT-9186 円弧のドラッグ: 中心から見た方位の差(反時計回りが正、(−180, 180])', () => {
  it('a. 反時計回り 90° は 90、時計回り 90° は −90、反対向きは 180', () => {
    expect(mapGizmoTurnDeg([0, 0], [1, 0], [0, 2])).toBeCloseTo(90, 9);
    expect(mapGizmoTurnDeg([1, 1], [2, 1], [1, 0])).toBeCloseTo(-90, 9);
    expect(mapGizmoTurnDeg([0, 0], [1, 0], [-1, 0])).toBe(180);
    expect(mapGizmoTurnDeg([0, 0], [1, 0], [-1, -1e-12])).toBeCloseTo(-180, 6);
  });
  it('b. 押した点か今の点が中心に重なれば null', () => {
    expect(mapGizmoTurnDeg([0, 0], [0, 0], [1, 0])).toBeNull();
    expect(mapGizmoTurnDeg([0, 0], [1, 0], [5e-7, 0])).toBeNull();
  });
});

describe('UT-9187 描き方: 円弧 → 矢印の順に縁取りと色で描き、強調する部品は白へ 0.45 寄せる', () => {
  it('a. 色: X 赤・Y 緑・円弧 青、強調は白へ寄せる', () => {
    expect(mapGizmoColor('x', false)).toBe('#ff0000');
    expect(mapGizmoColor('y', false)).toBe('#00ff00');
    expect(mapGizmoColor('rz', false)).toBe('#0000ff');
    expect(mapGizmoHighlight('#ff0000', 0.45)).toBe('#ff7373');
    expect(mapGizmoColor('rz', true)).toBe('#7373ff');
  });
  it('b. 偽の 2D の文脈に、円弧の線と矢じり、X・Y の線と矢じりの順で色を置く', () => {
    const strokes: string[] = [];
    const fills: string[] = [];
    let style = '';
    const ctx = {
      beginPath: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      closePath: () => undefined,
      set strokeStyle(v: string) {
        style = v;
      },
      get strokeStyle() {
        return style;
      },
      fillStyle: '',
      lineWidth: 0,
      lineCap: '',
      lineJoin: '',
      stroke() {
        strokes.push(style);
      },
      fill() {
        fills.push(this.fillStyle);
      },
    };
    drawMapGizmo(ctx as unknown as CanvasRenderingContext2D, layoutMapGizmo(spec(), toScreen)!, 'y');
    expect(fills).toEqual(['#0000ff', '#ff0000', '#73ff73']);
    expect(strokes).toEqual(['#333333', '#0000ff', '#333333', '#333333', '#ff0000', '#333333', '#333333', '#73ff73', '#333333']);
  });
});
