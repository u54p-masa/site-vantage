// renderer/edit/placement.ts(詳細設計 §2.11・§4.26・§5.19。test-unit/app-edit.yml の UT-608・UT-609、app-edit-branches.yml の UT-W171、app-edit-draft.yml の UT-706・UT-707・UT-710〜UT-712・UT-W221)。
import { describe, expect, it } from 'vitest';
import { isSelfIntersecting, type Point2 } from '@bundle-editor/core/geometry';
import { newVolume } from '../../../src/renderer/edit/mask-ops.ts';
import {
  clickPolygon,
  closePolygon,
  draftFigure,
  rectMask2dShape,
  rectVolumeShape,
  releaseRect,
  startPolygon,
  startRect,
  type DraftFigure,
  type PlanarDraft,
  type PolygonDraft,
  type RectDraft,
  type Segment2,
} from '../../../src/renderer/edit/placement.ts';

/** 頂点を順に足す(閉じる距離から遠いクリック)。 */
function polygon(kind: PolygonDraft['kind'], points: readonly Point2[]): PolygonDraft {
  let d = startPolygon(kind, points[0]!, 1);
  for (const p of points.slice(1)) {
    const step = clickPolygon(d, p, 100);
    if (step.kind !== 'added') throw new Error(`足せない: ${JSON.stringify(step)}`);
    d = step.draft;
  }
  return d;
}

describe('UT-608 置く道具: 矩形は 0.05 m 未満で離すと置かずに 1 つ目の角を置き、多角形は 3〜64 点で最初の頂点の 10 px 以内・Enter で閉じ、自己交差は理由を返して拒む', () => {
  it('UT-608 1. 矩形', () => {
    const pressed = startRect('volume', [0, 0], 1);
    expect(releaseRect(pressed, [0.049, 3], false)).toMatchObject({ kind: 'armed', draft: { phase: 'armed', start: [0, 0] } });
    const step = releaseRect(pressed, [2, 3], false);
    expect(step.kind).toBe('placed');
    const shape = step.kind === 'placed' ? (step.shape as ReturnType<typeof rectVolumeShape>) : null;
    expect(shape).toEqual({ type: 'rect', center: [1, 1.5], width: 2, depth: 3, rotationDeg: 0 });
    const v = newVolume({ id: 'n', name: 'n', shape: shape!, floorZ: 1 });
    expect([v.zBottom, v.zTop]).toEqual([0.9, 1.1]);
  });

  it('UT-608 2. 最初の頂点から 9.9 px は閉じ、10.1 px は頂点を足す', () => {
    const d = polygon('volume', [[0, 0], [4, 0], [4, 4]]);
    const closed = clickPolygon(d, [0.1, 0.1], 9.9);
    expect(closed).toEqual({ kind: 'closed', points: [[0, 0], [4, 0], [4, 4]] });
    const added = clickPolygon(d, [0.2, 3], 10.1);
    expect(added.kind).toBe('added');
    if (added.kind === 'added') expect(added.draft.points).toHaveLength(4);
  });

  it('UT-608 3. 2 点の Enter は閉じず 3 点は閉じる、64 点の後の 65 点目は上限で拒む', () => {
    expect(closePolygon(polygon('volume', [[0, 0], [4, 0]])).kind).toBe('added');
    expect(closePolygon(polygon('volume', [[0, 0], [4, 0], [4, 4]])).kind).toBe('closed');
    const circle = Array.from({ length: 64 }, (_, i): Point2 => [10 * Math.cos((i / 64) * 2 * Math.PI), 10 * Math.sin((i / 64) * 2 * Math.PI)]);
    const full = polygon('volume', circle);
    expect(full.points).toHaveLength(64);
    expect(clickPolygon(full, [0, 0], 100)).toMatchObject({ kind: 'rejected', reason: 'limit' });
  });

  it('UT-608 4. 自己交差になる頂点は理由 selfIntersect で拒む(core の isSelfIntersecting と同じ結果)', () => {
    const d = polygon('volume', [[0, 0], [4, 4], [4, 0]]);
    expect(isSelfIntersecting([[0, 0], [4, 4], [4, 0], [0, 4]])).toBe(true);
    expect(clickPolygon(d, [0, 4], 100)).toMatchObject({ kind: 'rejected', reason: 'selfIntersect' });
  });
});

describe('UT-609 置く道具: 2D 矩形は 0.2° 未満で離すと置かずに 1 つ目の角を置き、±180° をまたぐ短い弧を取り、極を囲む多角形は拒む', () => {
  it('UT-609 1〜3', () => {
    const drag = (start: Point2, end: Point2) => releaseRect(startRect('mask2d', start), end, false);
    expect(drag([10, 170], [20, -170])).toEqual({ kind: 'placed', shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } });
    expect(drag([10, -170], [20, 170])).toEqual({ kind: 'placed', shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } });
    expect(drag([10, 30], [10.19, 40])).toMatchObject({ kind: 'armed', draft: { phase: 'armed', start: [10, 30] } });
    expect(drag([10, 30], [10.2, 40]).kind).toBe('placed');
    expect(closePolygon(polygon('mask2d', [[80, 0], [80, 120], [80, -120]]))).toMatchObject({ kind: 'rejected', reason: 'pole' });
    expect(closePolygon(polygon('mask2d', [[10, 0], [20, 10], [10, 20]]))).toEqual({ kind: 'closed', points: [[10, 0], [20, 10], [10, 20]] });
  });
});

describe('UT-W171 2D マスクの多角形は足す途中の自己交差を拒み、閉じる時の自己交差(極でない)も selfIntersect で拒み、Backspace は最初の頂点だけなら取りやめ、継ぎ目に終わる矩形は lonMax を 180 にする', () => {
  it('UT-W171 1. 2D マスクの多角形の自己交差は足す途中と閉じる時の両方で selfIntersect', async () => {
    const d = polygon('mask2d', [[0, 0], [10, 10], [10, 0]]);
    const added = clickPolygon(d, [0, 10], 100);
    expect(added).toMatchObject({ kind: 'rejected', reason: 'selfIntersect' });
    const bowtie: PolygonDraft = { kind: 'mask2d', points: [[0, 0], [10, 10], [10, 0], [0, 10]], floorZ: 0 };
    expect(closePolygon(bowtie)).toMatchObject({ kind: 'rejected', reason: 'selfIntersect' });
    expect(closePolygon({ ...bowtie, points: [[0, 0], [10, 0], [10, 10], [0, 10]] }).kind).toBe('closed');
  });

  it('UT-W171 2. Backspace は 2 点なら 1 点に戻し、1 点なら null', async () => {
    const { popPolygon } = await import('../../../src/renderer/edit/placement.ts');
    const one = startPolygon('volume', [1, 2]);
    const two: PolygonDraft = { ...one, points: [[1, 2], [3, 4]] };
    expect(popPolygon(two)).toEqual(one);
    expect(popPolygon(one)).toBeNull();
  });

  it('UT-W171 3. 経度 170° から −180° への矩形は lonMin 170・lonMax 180(−180 にしない)', () => {
    const pressed = startRect('mask2d', [0, 170]);
    expect(releaseRect(pressed, [10, -180], false)).toEqual({ kind: 'placed', shape: { type: 'rect', latMin: 0, latMax: 10, lonMin: 170, lonMax: 180 } });
    expect(releaseRect(pressed, [10, 179], false)).toEqual({ kind: 'placed', shape: { type: 'rect', latMin: 0, latMax: 10, lonMin: 170, lonMax: 179 } });
    expect(rectMask2dShape([0, 170], [10, 179])).toEqual({ type: 'rect', latMin: 0, latMax: 10, lonMin: 170, lonMax: 179 });
  });
});

/** 線分の集合(向きと順を問わない)。 */
const segs = (list: readonly Segment2[]): Set<string> => new Set(list.map((s) => [JSON.stringify(s[0]), JSON.stringify(s[1])].sort().join('-')));
const poly = (kind: PolygonDraft['kind'], points: readonly Point2[]): PlanarDraft => ({ kind: 'polygon', draft: { kind, points, floorZ: 0 } });
const FIGURE_KEYS = new Set(['points', 'closable', 'solid', 'dashed', 'invalid']);
const RECT_3D: Extract<ReturnType<typeof rectVolumeShape>, object> = { type: 'rect', center: [1, 1.5], width: 2, depth: 3, rotationDeg: 0 };

describe('UT-706 3D の矩形の離した時の遷移: pressed はクリックか小さすぎれば armed、ドラッグで小さすぎなければ置き、armed は小さすぎない位置でだけ置く', () => {
  it('UT-706 a〜h', () => {
    const pressed = startRect('volume', [0, 0], 1);
    const armed: RectDraft = { ...pressed, phase: 'armed' };
    const rows = {
      a: releaseRect(pressed, [2, 3], true),
      b: releaseRect(pressed, [0.01, 0.01], true),
      c: releaseRect(pressed, [0.049, 3], false),
      d: releaseRect(pressed, [2, 3], false),
      e: releaseRect(armed, [2, 3], true),
      f: releaseRect(armed, [2, 3], false),
      g1: releaseRect(armed, [0.049, 3], true),
      g2: releaseRect(armed, [0.049, 3], false),
      h: releaseRect(armed, null, false),
    };
    for (const k of ['a', 'b', 'c', 'g1', 'g2', 'h'] as const) expect(rows[k]).toMatchObject({ kind: 'armed', draft: { kind: 'rect', phase: 'armed', start: [0, 0], floorZ: 1 } });
    for (const k of ['d', 'e', 'f'] as const) expect(rows[k]).toEqual({ kind: 'placed', shape: RECT_3D });
    expect(new Set(Object.values(rows).map((r) => r.kind))).toEqual(new Set(['armed', 'placed']));
  });
});

describe('UT-707 2D の矩形の離した時の遷移は 3D と同じで、クリックの後の対角で ±180° をまたぐ範囲を置き、0.2° 未満の位置では armed のまま', () => {
  it('UT-707 a〜d', () => {
    const a = releaseRect(startRect('mask2d', [10, 170]), [10, 170], true);
    expect(a).toMatchObject({ kind: 'armed', draft: { phase: 'armed', start: [10, 170] } });
    if (a.kind !== 'armed') return;
    expect(releaseRect(a.draft, [20, -170], true)).toEqual({ kind: 'placed', shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } });
    expect(releaseRect(a.draft, [10.19, 175], true)).toMatchObject({ kind: 'armed', draft: { start: [10, 170] } });
    expect(releaseRect(a.draft, null, true)).toMatchObject({ kind: 'armed', draft: { start: [10, 170] } });
  });
});

describe('UT-710 多角形の置いている途中の図形は機能設計 §2.17 の見え方の表の行と 1 対 1(点・実線・破線・閉じられる印・受け付けない位置)', () => {
  const SQ: Point2[] = [[0, 0], [4, 0], [4, 4]];
  it('UT-710 1〜3. 頂点 1〜3 個', () => {
    const a = draftFigure(poly('volume', [[0, 0]]), [4, 0], 50);
    expect([a.points, segs(a.dashed), a.solid, a.closable, a.invalid]).toEqual([[[0, 0]], segs([[[0, 0], [4, 0]]]), [], null, false]);
    const b = draftFigure(poly('volume', [[0, 0], [4, 0]]), [4, 4], 50);
    expect([b.points, segs(b.solid), segs(b.dashed), b.closable, b.invalid]).toEqual([[[0, 0], [4, 0]], segs([[[0, 0], [4, 0]]]), segs([[[4, 0], [4, 4]]]), null, false]);
    const c = draftFigure(poly('volume', SQ), [0, 4], 50);
    expect([c.points, segs(c.solid), segs(c.dashed), c.closable, c.invalid]).toEqual([
      SQ,
      segs([[[0, 0], [4, 0]], [[4, 0], [4, 4]]]),
      segs([[[4, 4], [0, 4]], [[0, 4], [0, 0]]]),
      null,
      false,
    ]);
  });

  it('UT-710 4. 最初の頂点まで 10 px は閉じられる印、10.1 px は無し', () => {
    const c = draftFigure(poly('volume', SQ), [0, 4], 50);
    const d10 = draftFigure(poly('volume', SQ), [0, 4], 10);
    expect(d10.closable).toEqual([0, 0]);
    expect([segs(d10.solid), segs(d10.dashed), d10.invalid]).toEqual([segs(c.solid), segs(c.dashed), c.invalid]);
    expect(draftFigure(poly('volume', SQ), [0, 4], 10.1).closable).toBeNull();
  });

  it('UT-710 5. 受け付けない位置は core の isSelfIntersecting と同じで、返す種類はどの行も 5 種', () => {
    const e: Point2[] = [[0, 0], [4, 4], [4, 0]];
    expect(isSelfIntersecting([...e, [0, 4]])).toBe(true);
    expect(isSelfIntersecting([...e, [2, -2]])).toBe(false);
    const bad = draftFigure(poly('volume', e), [0, 4], 50);
    const good = draftFigure(poly('volume', e), [2, -2], 50);
    expect([bad.invalid, good.invalid]).toEqual([true, false]);
    const all: DraftFigure[] = [bad, good, draftFigure(poly('volume', [[0, 0]]), [4, 0], 50), draftFigure(poly('volume', SQ), [0, 4], 10)];
    for (const f of all) expect(new Set(Object.keys(f))).toEqual(FIGURE_KEYS);
  });
});

describe('UT-711 矩形の置いている途中の図形は 1 つ目の角の点と、角とカーソルを対角とする 4 辺の破線で、pressed と armed で同じ、カーソルが直せなければ最後の対角のまま', () => {
  it('UT-711 a〜d', () => {
    const pressed: RectDraft = { ...startRect('volume', [0, 0]), current: [2, 3] };
    const armed: RectDraft = { ...pressed, phase: 'armed' };
    const box = segs([[[0, 0], [2, 0]], [[2, 0], [2, 3]], [[2, 3], [0, 3]], [[0, 3], [0, 0]]]);
    for (const [draft, cursor] of [
      [pressed, [2, 3]],
      [armed, [2, 3]],
      [armed, null],
    ] as const) {
      const f = draftFigure(draft, cursor, 50);
      expect([f.points, segs(f.dashed), f.solid, f.closable, f.invalid]).toEqual([[[0, 0]], box, [], null, false]);
    }
    const d = draftFigure({ ...startRect('mask2d', [10, 30]), phase: 'armed', current: [20, 40] }, [20, 40], 50);
    expect([d.points, segs(d.dashed), d.solid, d.closable, d.invalid]).toEqual([
      [[10, 30]],
      segs([[[10, 30], [20, 30]], [[20, 30], [20, 40]], [[20, 40], [10, 40]], [[10, 40], [10, 30]]]),
      [],
      null,
      false,
    ]);
  });
});

describe('UT-712 2D の多角形の受け付けない位置は、足す位置では自己交差だけ、閉じられる位置では極を囲む形も見る', () => {
  it('UT-712 a〜d', () => {
    const pole = poly('mask2d', [[80, 0], [80, 120], [80, -120]]);
    expect(draftFigure(pole, [70, 60], 50).invalid).toBe(false);
    const b = draftFigure(pole, [80, 1], 5);
    expect([b.invalid, b.closable]).toEqual([true, [80, 0]]);
    const c = poly('mask2d', [[0, 0], [10, 10], [10, 0]]);
    expect(draftFigure(c, [0, 10], 50).invalid).toBe(true);
    expect(draftFigure(c, [5, -5], 50).invalid).toBe(false);
  });
});

describe('UT-W221 置いている途中の図形の残りの枝: 64 点に足す位置は上限でも受け付けない位置にしない、3 点未満は 0 px でも閉じられる印を出さない、カーソルが直せない多角形は仮の辺・戻る辺を出さない', () => {
  it('UT-W221 a〜d', () => {
    const circle = Array.from({ length: 64 }, (_, i): Point2 => [10 * Math.cos((i / 64) * 2 * Math.PI), 10 * Math.sin((i / 64) * 2 * Math.PI)]);
    expect(draftFigure(poly('volume', circle), [0, 0], 50).invalid).toBe(false);
    const b = draftFigure(poly('volume', [[0, 0], [4, 0]]), [0, 0.1], 0);
    expect([b.closable, segs(b.dashed)]).toEqual([null, segs([[[4, 0], [0, 0.1]]])]);
    const c = draftFigure(poly('volume', [[0, 0], [4, 0], [4, 4]]), null, 50);
    expect([c.points.length, c.solid.length, c.dashed, c.closable]).toEqual([3, 2, [], null]);
    const d = draftFigure(poly('mask2d', [[0, 0]]), [5, 5], 50);
    expect([d.points, segs(d.dashed)]).toEqual([[[0, 0]], segs([[[0, 0], [5, 5]]])]);
  });
});

// ---- 続けて読む経度(正距円筒の表示。詳細設計 §2.18・§4.40。test-unit/app-pano-equirect.yml の UT-869・UT-870・UT-878) ----

describe('UT-869 続の矩形は経度の差 = 今 − 始めで範囲をとって畳み、幅 0.2° 未満と 360° 以上は armed に留め、置いている途中の図形は続けた値で描く', () => {
  const place = (start: Point2, current: Point2, lonMode: 'short' | 'continuous' = 'continuous') => releaseRect(startRect('mask2d', start, 0, lonMode), current, false);
  const lon = (step: ReturnType<typeof place>) => (step.kind === 'placed' && step.shape.type === 'rect' && 'lonMin' in step.shape ? [step.shape.lonMin, step.shape.lonMax] : step.kind);
  it('UT-869 1. 範囲と畳み方', () => {
    expect(place([10, 170], [20, 200])).toEqual({ kind: 'placed', shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -160 } });
    expect(lon(place([10, -170], [20, -200]))).toEqual([160, -170]);
    expect(lon(place([10, 500], [20, 530]))).toEqual([140, 170]);
    expect(lon(place([0, 0], [10, -250]))).toEqual([110, 0]);
  });
  it('UT-869 2. 幅の下限と上限・短の振る舞い', () => {
    for (const l of [0.19, 360, -360, 400]) {
      const step = place([0, 0], [10, l]);
      expect(step.kind, `${l}`).toBe('armed');
      expect(step.kind === 'armed' ? step.draft.start : null).toEqual([0, 0]);
    }
    expect(lon(place([0, 0], [10, 0.2]))).toEqual([0, 0.2]);
    const w = lon(place([0, 0], [10, 359.9])) as number[];
    expect(w[0]).toBe(0);
    expect(w[1]).toBeCloseTo(-0.1, 9);
    expect(lon(place([0, 0], [10, 110], 'short'))).toEqual([0, 110]);
  });
  it('UT-869 3. 置いている途中の図形', () => {
    const armed: RectDraft = { ...startRect('mask2d', [10, 170], 0, 'continuous'), phase: 'armed', current: [20, 200] };
    const f = draftFigure(armed, null, Number.POSITIVE_INFINITY);
    expect(f.points).toEqual([[10, 170]]);
    // 辺は向きを問わずに比べる。
    const key = (seg: readonly (readonly number[])[]) => seg.map((p) => JSON.stringify(p)).sort().join('-');
    expect(new Set(f.dashed.map(key))).toEqual(new Set([[[10, 170], [20, 170]], [[20, 170], [20, 200]], [[20, 200], [10, 200]], [[10, 200], [10, 170]]].map(key)));
  });
});

describe('UT-870 続の多角形は頂点を続けた値で持ち、前の頂点との経度の差の絶対値 180° 以上を拒み(閉じるときは最後と最初も)、閉じて畳む', () => {
  const build = (points: Point2[], lonMode: 'short' | 'continuous' = 'continuous'): PolygonDraft => ({ ...startPolygon('mask2d', points[0]!, 0, lonMode), points });
  it('UT-870 1. 閉じて畳む', () => {
    expect(closePolygon(build([[0, 170], [10, 200], [20, 190]]))).toEqual({ kind: 'closed', points: [[0, 170], [10, -160], [20, -170]] });
  });
  it('UT-870 2. 経度の差で拒む', () => {
    const d = build([[0, 0]]);
    for (const l of [180, -180]) expect(clickPolygon(d, [10, l], Number.POSITIVE_INFINITY)).toEqual({ kind: 'rejected', reason: 'lonSpan', draft: d });
    const ok = clickPolygon(d, [10, 179.9], Number.POSITIVE_INFINITY);
    expect(ok.kind === 'added' ? ok.draft.points : null).toEqual([[0, 0], [10, 179.9]]);
    const c = build([[0, 0], [10, 100], [20, 200]]);
    expect(closePolygon(c)).toMatchObject({ kind: 'rejected', reason: 'lonSpan' });
    expect(clickPolygon(c, [0, 0], 0)).toMatchObject({ kind: 'rejected', reason: 'lonSpan' });
  });
  it('UT-870 3. 短との違いと自己交差', () => {
    expect(clickPolygon(build([[0, 170]]), [10, -170], Number.POSITIVE_INFINITY)).toMatchObject({ kind: 'rejected', reason: 'lonSpan' });
    expect(clickPolygon(build([[0, 170]], 'short'), [10, -170], Number.POSITIVE_INFINITY).kind).toBe('added');
    expect(clickPolygon(build([[0, 0], [10, 10], [10, 0]]), [0, 10], Number.POSITIVE_INFINITY)).toMatchObject({ kind: 'rejected', reason: 'selfIntersect' });
  });
});

describe('UT-878 続の多角形の置いている途中の図形は、経度の差の拒否になる位置を受け付けない位置(赤)として描く', () => {
  const build = (points: Point2[], lonMode: 'short' | 'continuous' = 'continuous'): PlanarDraft => ({ kind: 'polygon', draft: { ...startPolygon('mask2d', points[0]!, 0, lonMode), points } });
  it('UT-878 1. 仮の辺の経度の差', () => {
    expect(draftFigure(build([[0, 0]]), [10, 180], Number.POSITIVE_INFINITY).invalid).toBe(true);
    expect(draftFigure(build([[0, 0]]), [10, 179.9], Number.POSITIVE_INFINITY).invalid).toBe(false);
    expect(draftFigure(build([[0, 0]], 'short'), [10, 200], Number.POSITIVE_INFINITY).invalid).toBe(false);
  });
  it('UT-878 2. 閉じられるときは最後と最初の経度の差', () => {
    expect(draftFigure(build([[0, 0], [10, 100], [20, 200]]), [0, 0], 0).invalid).toBe(true);
    expect(draftFigure(build([[0, 0], [10, 50], [20, 10]]), [0, 0], 0).invalid).toBe(false);
  });
});

describe('UT-1966 ダブルクリックの 2 回目は同じ位置の頂点を足さない', () => {
  it('UT-1966 同じ位置は足さず、閉じると 3 点', () => {
    const draft = polygon('mask2d', [[10, 0], [20, 10], [10, 20]]);
    const step = clickPolygon(draft, [10, 20], 100);
    expect(step).toEqual({ kind: 'added', draft });
    expect(closePolygon(draft)).toEqual({ kind: 'closed', points: [[10, 0], [20, 10], [10, 20]] });
    expect(clickPolygon(draft, [11, 21], 100)).toMatchObject({ kind: 'added', draft: { points: [[10, 0], [20, 10], [10, 20], [11, 21]] } });
  });
});
