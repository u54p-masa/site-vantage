// hide-volume-session.ts(詳細設計 §62.15〜§62.17。単体試験仕様 test-unit/hide-volume-2.yml の UT-7200〜UT-7208・UT-7210〜UT-7218・UT-7220〜UT-7223)。純関数を値で確かめる。
import { describe, expect, it } from 'vitest';
import { isHideRect, parseHideVolume, type HideVertex, type HideVolume } from '../../../src/shared/hide-volume.ts';
import { DEFAULT_RELOCATION } from '../../../src/renderer/app/model3d/model3d-ui.ts';
import {
  HIDE_SESSION,
  closestZOnVertical,
  defaultHideRect,
  dragCorner,
  hideLocalBox,
  hideMarkerPoints,
  hidePivotPlate,
  hideProxyPose,
  hideSessionGuideKey,
  hideShapeIssue,
  insertVertex,
  metersPerPx,
  moveVertex,
  nameIssue,
  nudgeMove,
  nudgeRotate,
  placeRect,
  rayToFloor,
  removeVertex,
  saveBlock,
  selectVertex,
  setMode,
  setMoveStep,
  setName,
  setRelocation,
  setRotateStep,
  setSpace,
  shapeCenter,
  shapeFromProxy,
  shapeSavable,
  shortcutBlock,
  spaceShown,
  startCreateSession,
  startEditSession,
  toPolygon,
  toSavedVolume,
  topFromDrag,
  transformShape,
  withShape,
  type HideSession,
  type HideSessionShape,
} from '../../../src/renderer/view/hide-volume-session.ts';

const close = (a: readonly HideVertex[], b: readonly HideVertex[], d = 9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(b[i]![0], d);
    expect(p[1]).toBeCloseTo(b[i]![1], d);
  });
};
const rect = (cx = 0, cy = 0): HideSessionShape => defaultHideRect([cx, cy, 0]);
const poly = (vertices: HideVertex[], bottom = 0, top = 1): HideSessionShape => ({ kind: 'polygon', vertices, bottom, top });
const SQUARE: HideVertex[] = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
];
const placed = (shape: HideSessionShape, extra: Partial<HideSession> = {}): HideSession => ({ ...startCreateSession('N', null), shape, ...extra });
/** 中心 (cx, cy)・幅 w・奥行 d・角 deg の矩形を回して作る。 */
const rotatedRect = (deg: number, w = 2, d = 1, cx = 5, cy = 7): HideSessionShape => transformShape({ kind: 'rect', vertices: defaultHideRect([0, 0, 0]).vertices.map(([x, y]) => [(x * w) / 2, (y * d) / 2] as const), bottom: 0, top: 1 }, [0, 0], deg, [cx, cy, 0]);
const vol = (over: Partial<HideVolume> = {}): HideVolume => ({ id: 'v', name: 'V', shape: 'polygon', vertices: SQUARE, bottom: 1, top: 3, enabled: false, ...over });

describe('UT-7200 HIDE_SESSION と placeRect', () => {
  it('a. 定数は mmview2 と同じ値', () => {
    expect(HIDE_SESSION).toMatchObject({ rectSide: 2, rectHeight: 1, minRectSide: 0.05, minHeight: 0.01, minArea: 0.01, coordStep: 0.001, angleStep: 0.1, moveStepMm: 10, rotateStepDeg: 15, pickMaxM: 1000, maxVertices: 64, minVertices: 3 });
  });
  it('b. 置く前のときだけ点を中心に 2 m × 2 m・高さ 1 m を (−,−) の隅から反時計回りで置く', () => {
    const s = startCreateSession('N', null);
    const p = placeRect(s, [10.0004, 20, 3.25]);
    expect(p.shape!.kind).toBe('rect');
    close(p.shape!.vertices, [
      [9, 19],
      [11, 19],
      [11, 21],
      [9, 21],
    ]);
    expect([p.shape!.bottom, p.shape!.top]).toEqual([3.25, 4.25]);
    expect(isHideRect(p.shape!.vertices)).toBe(true);
    expect(placeRect(p, [0, 0, 0])).toBe(p);
  });
});

describe('UT-7201 startCreateSession・startEditSession', () => {
  it('a〜c', () => {
    const a = startCreateSession('スペースクリア 3', null);
    expect(a).toMatchObject({ kind: 'create', targetId: null, shape: null, mode: 'shape', space: 'object', name: 'スペースクリア 3', selected: null, notice: null, moveStepMm: 10, rotateStepDeg: 15, before: null });
    expect(a.relocation).toBe(DEFAULT_RELOCATION);
    const b = startCreateSession('N', [0, 0, 0]);
    expect(b.shape!.kind).toBe('rect');
    const v = vol();
    const c = startEditSession(v);
    expect(c).toMatchObject({ kind: 'edit', targetId: 'v', name: 'V', mode: 'shape', before: v });
    expect(c.shape).toEqual({ kind: 'polygon', vertices: SQUARE, bottom: 1, top: 3 });
  });
});

describe('UT-7202 setMode・setSpace・setName・setMoveStep・setRotateStep・setRelocation', () => {
  it('a〜e', () => {
    const before = startCreateSession('N', null);
    expect(setMode(before, 'move')).toBe(before);
    const s = { ...placed(poly(SQUARE)), selected: 2, notice: 'intersect' as const };
    const m = setMode(s, 'move');
    expect(m.mode).toBe('move');
    expect(m.selected).toBe(2);
    expect(m.notice).toBeNull();
    expect(setMode(m, 'move')).toBe(m);
    expect(setSpace(s, 'site').space).toBe('site');
    expect(setSpace(s, 'site').notice).toBeNull();
    expect(setName(s, ' x ').name).toBe(' x ');
    expect(setMoveStep(s, 100).moveStepMm).toBe(100);
    expect(setMoveStep(s, 0)).toBe(s);
    expect(setMoveStep(s, Number.NaN)).toBe(s);
    expect(setRotateStep(s, 1).rotateStepDeg).toBe(1);
    expect(setRotateStep(s, -1)).toBe(s);
    const r = setRelocation(s, { limit: 'horizontal' });
    expect(r.relocation).toEqual({ ...DEFAULT_RELOCATION, limit: 'horizontal' });
    expect(setRelocation(r, { toggle: 'align' }).relocation.alignToFace).toBe(true);
    expect(setRelocation(r, { pivot: 'pos-x' }).relocation.pivot).toBe('pos-x');
    // 「水平にする」は受けない(いつも水平)
    expect(setRelocation(r, { toggle: 'level' })).toBe(r);
  });
});

describe('UT-7203 shortcutBlock・spaceShown', () => {
  it('a〜c', () => {
    expect(shortcutBlock(startCreateSession('N', null))).toBe('notPlaced');
    const r = placed(rect());
    expect(shortcutBlock(r)).toBeNull();
    expect(spaceShown(startCreateSession('N', null))).toBe(false);
    expect(spaceShown(setMode(r, 'move'))).toBe(true);
    expect(spaceShown(setMode(r, 'rotate'))).toBe(true);
    expect(spaceShown(r)).toBe(false);
    expect(spaceShown(setMode(r, 'relocate'))).toBe(false);
    const p = setMode(placed(poly(SQUARE), { space: 'object' }), 'move');
    expect(spaceShown(p)).toBe(false);
    expect(p.space).toBe('object');
  });
});

describe('UT-7204 saveBlock・nameIssue', () => {
  it('a〜f', () => {
    expect(saveBlock(startCreateSession('', null))).toBe('notPlaced');
    expect(saveBlock(placed(poly([[0, 0], [0.05, 0], [0.05, 0.05]]), { name: '' }))).toBe('invalidShape');
    expect(saveBlock(placed({ ...rect(), top: 0.005 }, { name: '' }))).toBe('invalidShape');
    expect(saveBlock(placed(rect(), { name: '  ' }))).toBe('nameEmpty');
    expect(saveBlock(placed(rect(), { name: '字'.repeat(101) }))).toBe('nameTooLong');
    expect(saveBlock(placed(rect(), { name: '𠮷'.repeat(100) }))).toBeNull();
    expect(nameIssue('')).toBe('nameEmpty');
    expect(nameIssue('a'.repeat(101))).toBe('nameTooLong');
    expect(nameIssue(' a ')).toBeNull();
    // 面積 0.01 ㎡ちょうど・高さ 0.01 m ちょうどは保存できる
    expect(shapeSavable(poly([[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]], 0, 0.01))).toBe(true);
  });
});

describe('UT-7205 toSavedVolume', () => {
  it('a〜c', () => {
    expect(toSavedVolume(startCreateSession('N', null), 'id', true)).toBeNull();
    expect(toSavedVolume(placed(rect(), { name: ' ' }), 'id', true)).toBeNull();
    const v = toSavedVolume(placed(rect(3, 4), { name: '  名前 ' }), 'id1', false)!;
    expect(v).toMatchObject({ id: 'id1', name: '名前', shape: 'rect', enabled: false, bottom: 0, top: 1 });
    expect(parseHideVolume(v)).toEqual(v);
  });
});

describe('UT-7206 hideSessionGuideKey', () => {
  it('置く前・移動と回転・再配置・形状編集の矩形と多角形・属性編集', () => {
    const k = (s: HideSession): string => hideSessionGuideKey(s).replace('hideVolume.editor.guide.', '');
    expect(k(startCreateSession('N', null))).toBe('beforePlace');
    const r = placed(rect());
    expect(k(setMode(r, 'move'))).toBe('transform');
    expect(k(setMode(r, 'rotate'))).toBe('transform');
    expect(k(setMode(r, 'relocate'))).toBe('relocate');
    expect(k(r)).toBe('shapeRect');
    expect(k(placed(poly(SQUARE)))).toBe('shapePolygon');
    expect(k(setMode(r, 'attributes'))).toBe('attributes');
  });
});

describe('UT-7207 toPolygon', () => {
  it('矩形で形状編集のときだけ頂点を変えずに多角形にする', () => {
    const r = placed(rect());
    const p = toPolygon(r);
    expect(p.shape!.kind).toBe('polygon');
    expect(p.shape!.vertices).toBe(r.shape!.vertices);
    expect(toPolygon(setMode(r, 'move')).shape!.kind).toBe('rect');
    expect(toPolygon(p)).toBe(p);
    const b = startCreateSession('N', null);
    expect(toPolygon(b)).toBe(b);
  });
});

describe('UT-7208 遷移の分岐', () => {
  it('withShape・selectVertex・置く前', () => {
    const s = placed(poly(SQUARE), { selected: 3 });
    const a = withShape(s, poly(SQUARE), 'tooClose');
    expect(a.notice).toBe('tooClose');
    expect(a.selected).toBe(3);
    expect(withShape(a, poly(SQUARE)).notice).toBeNull();
    // 頂点が減って選んだ番号が範囲の外になったら外す・矩形では外す
    expect(withShape(s, poly(SQUARE.slice(0, 3))).selected).toBeNull();
    expect(withShape(s, rect()).selected).toBeNull();
    // selectVertex
    expect(selectVertex(s, 1).selected).toBe(1);
    expect(selectVertex(s, 9).selected).toBeNull();
    expect(selectVertex(s, null).selected).toBeNull();
    expect(selectVertex(s, 1.5).selected).toBeNull();
    const r = placed(rect());
    expect(selectVertex(r, 0)).toBe(r);
    const b = startCreateSession('N', null);
    expect(selectVertex(b, 0)).toBe(b);
    // 置く前への値の遷移は値だけ替える
    expect(setName(b, 'x').shape).toBeNull();
    expect(hideMarkerPoints(b)).toEqual([]);
    expect(nudgeMove(b, 'x', 1)).toBe(b);
    expect(nudgeRotate(b, 1)).toBe(b);
  });
});

describe('UT-7210 dragCorner は対角を固定して辺を 0.001 m に丸め、回した矩形でも角の番号が同じ隅', () => {
  it('a〜b', () => {
    const r = rect();
    // 角 2(+,+)を (2.0004, 0.5) へ: 対角 0 の (−1, −1) を固定
    const a = dragCorner(r, 2, [2.0004, 0.5]);
    close(a.vertices, [
      [-1, -1],
      [2, -1],
      [2, 0.5],
      [-1, 0.5],
    ]);
    expect(a.kind).toBe('rect');
    const rr = rotatedRect(30);
    const fixed = rr.vertices[0]!;
    const target = rr.vertices[2]!;
    const b = dragCorner(rr, 2, [target[0] + 1, target[1] + 1]);
    close([b.vertices[0]!], [fixed]);
    expect(isHideRect(b.vertices)).toBe(true);
    // 角 2 は (+,+) のまま: 角 0 から見て u・v の両方の正の側
    const u = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)] as const;
    const v = [-u[1], u[0]] as const;
    const d = [b.vertices[2]![0] - fixed[0], b.vertices[2]![1] - fixed[1]] as const;
    expect(d[0] * u[0] + d[1] * u[1]).toBeGreaterThan(0);
    expect(d[0] * v[0] + d[1] * v[1]).toBeGreaterThan(0);
  });
});

describe('UT-7211 dragCorner は辺を 0.05 m で止め、反対の側へ越えても裏返さない', () => {
  it('a〜b', () => {
    const r = rect();
    const a = dragCorner(r, 2, [-1.01, -1.01]);
    close(a.vertices, [
      [-1, -1],
      [-0.95, -1],
      [-0.95, -0.95],
      [-1, -0.95],
    ]);
    const b = dragCorner(r, 2, [-5, -5]);
    close(b.vertices, a.vertices);
    // 矩形でない形・範囲の外の角は形のまま
    const p = poly(SQUARE);
    expect(dragCorner(p, 0, [9, 9])).toBe(p);
    expect(dragCorner(r, 4, [9, 9])).toBe(r);
  });
});

describe('UT-7212 moveVertex・insertVertex', () => {
  it('a〜c', () => {
    const p = poly(SQUARE);
    expect(moveVertex(p, 1, [3.00049, -0.0004]).vertices[1]).toEqual([3, -0]);
    expect(moveVertex(p, 9, [0, 0])).toBe(p);
    const r = insertVertex(p, 1, [2.5, 1]);
    expect(typeof r).toBe('object');
    if (typeof r === 'string') return;
    expect(r.index).toBe(2);
    expect(r.shape.vertices[2]).toEqual([2.5, 1]);
    expect(r.shape.vertices).toHaveLength(5);
    const many = poly(Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 10, Math.sin((i / 64) * 2 * Math.PI) * 10] as const));
    expect(insertVertex(many, 0, [0, 0])).toBe('vertexLimit');
  });
});

describe('UT-7213 removeVertex', () => {
  it('a〜d', () => {
    expect(removeVertex(poly(SQUARE.slice(0, 3)), 0)).toBe('minVertices');
    // 消すと自己交差する形: 切り欠きのある 5 頂点から (4, 0) を消す
    const bow = poly([
      [0, 0],
      [4, 0],
      [4, 4],
      [2, 1],
      [0, 4],
    ]);
    expect(hideShapeIssue(bow.vertices)).toBeNull();
    const removed = removeVertex(bow, 1);
    expect(removed).toBe('intersect');
    const ok = removeVertex(poly(SQUARE), 2);
    if (typeof ok === 'string') throw new Error(ok);
    expect(ok.shape.vertices).toEqual([SQUARE[0], SQUARE[1], SQUARE[3]]);
    expect(ok.selected).toBe(1);
    const first = removeVertex(poly(SQUARE), 0);
    if (typeof first === 'string') throw new Error(first);
    expect(first.selected).toBe(0);
  });
});

describe('UT-7214 hideShapeIssue', () => {
  it('a〜d', () => {
    expect(hideShapeIssue([])).toBeNull();
    expect(hideShapeIssue(Array.from({ length: 65 }, (_, i) => [i, i * i] as const))).toBe('vertexLimit');
    expect(
      hideShapeIssue([
        [0, 0],
        [2, 2],
        [2, 0],
        [0, 2],
      ]),
    ).toBe('intersect');
    expect(
      hideShapeIssue([
        [0, 0],
        [2, 0],
        [2.005, 0],
        [0, 2],
      ]),
    ).toBe('tooClose');
    // 小さすぎる形は咎めない(保存の条件で見る)・大きな座標でも相対で判定する
    expect(
      hideShapeIssue([
        [100000, 200000],
        [100000.05, 200000],
        [100000.05, 200000.05],
      ]),
    ).toBeNull();
  });
});

describe('UT-7215 ポリゴン化の頂点の順と shapeCenter', () => {
  it('a〜d', () => {
    const rr = rotatedRect(40);
    const p = toPolygon(placed(rr)).shape!;
    // (−幅/2, −奥行/2) の隅から反時計回り
    const local = p.vertices.map(([x, y]) => {
      const dx = x - 5;
      const dy = y - 7;
      const c = Math.cos((-40 * Math.PI) / 180);
      const s = Math.sin((-40 * Math.PI) / 180);
      return [dx * c - dy * s, dx * s + dy * c] as const;
    });
    close(local, [
      [-1, -0.5],
      [1, -0.5],
      [1, 0.5],
      [-1, 0.5],
    ]);
    close([shapeCenter(rr)], [[5, 7]]);
    // 多角形は面積の重心(L 字)
    const l = poly([
      [0, 0],
      [2, 0],
      [2, 1],
      [1, 1],
      [1, 2],
      [0, 2],
    ]);
    close([shapeCenter(l)], [[5 / 6, 5 / 6]]);
    // 面積 0 は平均
    close(
      [
        shapeCenter(
          poly([
            [0, 0],
            [1, 0],
            [2, 0],
          ]),
        ),
      ],
      [[1, 0]],
    );
    expect(shapeCenter({ kind: 'polygon', vertices: [] })).toEqual([0, 0]);
  });
});

describe('UT-7216 closestZOnVertical・metersPerPx', () => {
  it('a〜d', () => {
    // 斜め下を見る視線: (0, 0, 10) から (1, 0, −1) 方向 → x = 5 の鉛直線の最近接点は z = 5
    expect(closestZOnVertical([5, 0], [0, 0, 10], [1, 0, -1])!).toBeCloseTo(5, 9);
    // 真下に近い(水平の成分 < sin 15°)は null
    expect(closestZOnVertical([0, 0], [0, 0, 10], [0.2, 0, -1])).toBeNull();
    expect(closestZOnVertical([0, 0], [0, 0, 10], [0, 0, 0])).toBeNull();
    // 最近接点がカメラの後ろ
    expect(closestZOnVertical([-5, 0], [0, 0, 10], [1, 0, -1])).toBeNull();
    expect(metersPerPx({ fov: 90 }, 100, 10)).toBeCloseTo(0.2, 9);
    expect(metersPerPx({ fov: 60, orthoHeight: 50 }, 100, 999)).toBe(0.5);
    expect(metersPerPx({ fov: 60, orthoHeight: null }, 100, 10)).toBeCloseTo((2 * 10 * Math.tan(Math.PI / 6)) / 100, 9);
    expect(metersPerPx({ fov: 60 }, 0, 10)).toBe(0);
  });
});

describe('UT-7217 topFromDrag・rayToFloor', () => {
  it('a〜d', () => {
    const r = { ...rect(), bottom: 2, top: 3 };
    expect(topFromDrag(r, 3, 0.12345).top).toBeCloseTo(3.123, 9);
    expect(topFromDrag(r, 3, -5).top).toBeCloseTo(2.01, 9);
    expect(rayToFloor([0, 0, 10], [1, 0, -1], 0)).toEqual([10, 0]);
    expect(rayToFloor([0, 0, 10], [1, 0, 0], 0)).toBeNull();
    expect(rayToFloor([0, 0, 10], [1, 0, 1], 0)).toBeNull();
    expect(rayToFloor([0, 0, 10], [1000, 0, -1], 0)).toBeNull();
  });
});

describe('UT-7218 幾何の分岐', () => {
  it('a. dragCorner の 4 つの角(回した矩形)', () => {
    const rr = rotatedRect(-70, 3, 1.5);
    for (let k = 0; k < 4; k++) {
      const opp = rr.vertices[(k + 2) % 4]!;
      const cur = rr.vertices[k]!;
      const out = dragCorner(rr, k, [cur[0] + (cur[0] - opp[0]) * 0.5, cur[1] + (cur[1] - opp[1]) * 0.5]);
      close([out.vertices[(k + 2) % 4]!], [opp], 6);
      expect(isHideRect(out.vertices)).toBe(true);
    }
  });
  it('b. closestZOnVertical の水平の成分の境界の両側', () => {
    const s15 = Math.sin((15 * Math.PI) / 180);
    const dir = (h: number): [number, number, number] => [h, 0, -Math.sqrt(1 - h * h)];
    expect(closestZOnVertical([1, 0], [0, 0, 10], dir(s15 - 1e-6))).toBeNull();
    expect(closestZOnVertical([1, 0], [0, 0, 10], dir(s15 + 1e-6))).not.toBeNull();
  });
  it('c. topFromDrag の高さの下限ちょうど・hideShapeIssue の 64 頂点ちょうど', () => {
    const r = { ...rect(), bottom: 0, top: 1 };
    expect(topFromDrag(r, 1, -0.99).top).toBeCloseTo(0.01, 9);
    const ring = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 10, Math.sin((i / 64) * 2 * Math.PI) * 10] as const);
    expect(hideShapeIssue(ring)).toBeNull();
  });
});

describe('UT-7220 transformShape', () => {
  it('回してから平行移動し、高さに Z を足し、矩形は矩形のまま', () => {
    const r = rect();
    const t = transformShape(r, [0, 0], 90, [10, 20, 3]);
    close(t.vertices, [
      [11, 19],
      [11, 21],
      [9, 21],
      [9, 19],
    ]);
    expect([t.bottom, t.top]).toEqual([3, 4]);
    expect(isHideRect(t.vertices)).toBe(true);
    expect(t.kind).toBe('rect');
  });
});

describe('UT-7221 nudgeMove', () => {
  it('a〜c', () => {
    const rr = rotatedRect(90, 2, 1, 0, 0);
    const s = setMode(placed(rr, { moveStepMm: 1.4 }), 'move');
    // OBJECT 座標の X は矩形の幅の向き(90° 回したので +y)
    const a = nudgeMove(s, 'x', 1).shape!;
    expect(a.vertices[0]![1] - rr.vertices[0]![1]).toBeCloseTo(0.001, 9);
    expect(a.vertices[0]![0] - rr.vertices[0]![0]).toBeCloseTo(0, 9);
    // Y は奥行の向き(−x)
    const y = nudgeMove(s, 'y', 1).shape!;
    expect(y.vertices[0]![0] - rr.vertices[0]![0]).toBeCloseTo(-0.001, 9);
    // サイトの座標
    const site = nudgeMove(setSpace(s, 'site'), 'x', -1).shape!;
    expect(site.vertices[0]![0] - rr.vertices[0]![0]).toBeCloseTo(-0.001, 9);
    // Z はいつもサイトの Z
    const z = nudgeMove(s, 'z', 1).shape!;
    expect([z.bottom, z.top]).toEqual([0.001, 1.001]);
    // 多角形は space によらずサイトの軸
    const p = nudgeMove(setMode(placed(poly(SQUARE), { moveStepMm: 10 }), 'move'), 'y', 1).shape!;
    expect(p.vertices[0]).toEqual([0, 0.01]);
  });
});

describe('UT-7222 nudgeRotate', () => {
  it('回転量 × 符号を 0.1° に丸めて中心のまわりに回す', () => {
    const s = placed(poly(SQUARE), { rotateStepDeg: 90.04 });
    const a = nudgeRotate(s, 1).shape!;
    close(a.vertices, [
      [2, 0],
      [2, 2],
      [0, 2],
      [0, 0],
    ]);
    const b = nudgeRotate(s, -1).shape!;
    close(b.vertices, [
      [0, 2],
      [0, 0],
      [2, 0],
      [2, 2],
    ]);
  });
});

describe('UT-7223 hidePivotPlate・hideLocalBox', () => {
  it('a〜d', () => {
    const r = { ...rect(10, 20), bottom: 1, top: 3 };
    expect(hidePivotPlate(r, 'origin')).toBeNull();
    expect(hideLocalBox(r)).toEqual({ min: [-1, -1, 0], max: [1, 1, 2] });
    const top = hidePivotPlate(r, 'top')!;
    expect(top.map((p) => p[2])).toEqual([3, 3, 3, 3]);
    close(
      top.map(([x, y]) => [x, y] as const),
      [
        [9, 19],
        [11, 19],
        [11, 21],
        [9, 21],
      ],
    );
    expect(hidePivotPlate(r, 'bottom')!.every((p) => p[2] === 1)).toBe(true);
    for (const [pivot, axis, value] of [
      ['pos-x', 0, 11],
      ['neg-x', 0, 9],
      ['pos-y', 1, 21],
      ['neg-y', 1, 19],
    ] as const) {
      const plate = hidePivotPlate(r, pivot)!;
      expect(plate).toHaveLength(4);
      for (const p of plate) expect(p[axis]).toBeCloseTo(value, 9);
    }
    // 回した矩形は矩形の軸で、多角形は重心からのサイトの軸の外接箱
    const rr = rotatedRect(90, 2, 1, 0, 0);
    const px = hidePivotPlate(rr, 'pos-x')!;
    for (const p of px) expect(p[1]).toBeCloseTo(1, 9);
    const l = poly([
      [0, 0],
      [3, 0],
      [0, 3],
    ]);
    const box = hideLocalBox(l);
    expect(box.min[0]).toBeCloseTo(-1, 9);
    expect(box.max[0]).toBeCloseTo(2, 9);
    expect(hidePivotPlate(l, 'neg-x')!.every((p) => Math.abs(p[0]) < 1e-9)).toBe(true);
  });
  it('e. 代理の姿勢と形の往復(shapeFromProxy)・頂点の印', () => {
    const rr = rotatedRect(30);
    const pose = hideProxyPose(rr);
    close([[pose.position[0], pose.position[1]]], [[5, 7]]);
    expect(pose.deg).toBeCloseTo(30, 9);
    const moved = shapeFromProxy(rr, pose, { position: [pose.position[0] + 1.00049, pose.position[1], pose.position[2] + 2], deg: pose.deg + 360 + 10.04 });
    expect(hideProxyPose(moved).deg).toBeCloseTo(40, 9);
    expect(hideProxyPose(moved).position[0]).toBeCloseTo(6, 9);
    expect(moved.bottom).toBe(2);
    expect(hideProxyPose(poly(SQUARE)).deg).toBe(0);
    const p = setMode(placed(poly(SQUARE, 1, 2)), 'move');
    expect(hideMarkerPoints(p)).toEqual(SQUARE.map(([x, y]) => [x, y, 1]));
    expect(hideMarkerPoints(placed(poly(SQUARE)))).toEqual([]);
    expect(hideMarkerPoints(setMode(placed(rect()), 'move'))).toEqual([]);
  });
});
