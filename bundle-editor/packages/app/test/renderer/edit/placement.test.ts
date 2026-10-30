// renderer/edit/placement.ts(詳細設計 §4.26・§5.19。test-unit/app-edit.yml の UT-608・UT-609)。
import { describe, expect, it } from 'vitest';
import { isSelfIntersecting, type Point2 } from '@bundle-editor/core/geometry';
import { newVolume } from '../../../src/renderer/edit/mask-ops.ts';
import { clickPolygon, closePolygon, rectMask2dShape, rectVolumeShape, startPolygon, type PolygonDraft } from '../../../src/renderer/edit/placement.ts';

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

describe('UT-608 置く道具: 矩形は 0.05 m 未満を捨て、多角形は 3〜64 点で最初の頂点の 10 px 以内・Enter で閉じ、自己交差は理由を返して拒む', () => {
  it('UT-608 1. 矩形', () => {
    expect(rectVolumeShape([0, 0], [0.049, 3])).toBeNull();
    const shape = rectVolumeShape([0, 0], [2, 3]);
    expect(shape).toEqual({ type: 'rect', center: [1, 1.5], width: 2, depth: 3, rotationDeg: 0 });
    const v = newVolume({ id: 'n', name: 'n', shape: shape!, floorZ: 1 });
    expect([v.zBottom, v.zTop]).toEqual([0.9, 3]);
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

describe('UT-609 置く道具: 2D 矩形は 0.2° 未満を捨て ±180° をまたぐ短い弧を取り、極を囲む多角形は拒む', () => {
  it('UT-609 1〜3', () => {
    expect(rectMask2dShape([10, 170], [20, -170])).toEqual({ type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 });
    expect(rectMask2dShape([10, -170], [20, 170])).toEqual({ type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 });
    expect(rectMask2dShape([10, 30], [10.19, 40])).toBeNull();
    expect(rectMask2dShape([10, 30], [10.2, 40])).not.toBeNull();
    expect(closePolygon(polygon('mask2d', [[80, 0], [80, 120], [80, -120]]))).toMatchObject({ kind: 'rejected', reason: 'pole' });
    expect(closePolygon(polygon('mask2d', [[10, 0], [20, 10], [10, 20]]))).toEqual({ kind: 'closed', points: [[10, 0], [20, 10], [10, 20]] });
  });
});
