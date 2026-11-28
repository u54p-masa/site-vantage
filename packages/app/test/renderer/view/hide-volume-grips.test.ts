// hide-volume-grips.ts と、session の面の垂直変形(詳細設計 §62.16・§62.18.2。単体試験仕様 test-unit/hide-volume-8.yml の UT-8680・UT-8681)。
import { describe, expect, it } from 'vitest';
import { HIDE_GRIP, HIDE_GRIP_IDLE, type HideGripState, hideGripDeadline, hideGripLayout, hideGripTarget, hideRayTooShallow, hideRotationAngleDeg, nextHideGripState } from '../../../src/renderer/view/hide-volume-grips.ts';
import { bottomFromDrag, hideFaceZ, startCreateSession, topFromDrag } from '../../../src/renderer/view/hide-volume-session.ts';

const TOP0 = { face: 'top', index: 0 } as const;
const BOTTOM2 = { face: 'bottom', index: 2 } as const;

describe('UT-8680 取っ手の出し入れの状態・置き場・回転の角', () => {
  it('a. 隅に載せると出し、取っ手に載せると載せている種類を持ち、外れると今から 1 秒数え、数えている間の外れは始まりを延ばさない', () => {
    const s1 = nextHideGripState(HIDE_GRIP_IDLE, { kind: 'corner', corner: TOP0 }, 0);
    expect(s1).toEqual({ corner: TOP0, leftAt: null, hovered: null });
    expect(nextHideGripState(s1, { kind: 'corner', corner: TOP0 }, 5)).toBe(s1);
    const s2 = nextHideGripState(s1, { kind: 'grip', grip: 'rotate' }, 10);
    expect(s2).toEqual({ corner: TOP0, leftAt: null, hovered: 'rotate' });
    expect(nextHideGripState(s2, { kind: 'grip', grip: 'rotate' }, 11)).toBe(s2);
    const s3 = nextHideGripState(s2, { kind: 'none' }, 100);
    expect(s3).toEqual({ corner: TOP0, leftAt: 100, hovered: null });
    expect(nextHideGripState(s3, { kind: 'none' }, 600)).toBe(s3);
    expect(hideGripDeadline(s3)).toBe(100 + HIDE_GRIP.graceMs);
    expect(hideGripTarget(s3, 1099)).toEqual(TOP0);
    expect(hideGripTarget(s3, 1100)).toBeNull();
  });
  it('b. 猶予の間に取っ手・隅へ戻ると数えるのをやめ、別の隅へは猶予によらずすぐ替え、切れた後の外れ・取っ手は出していない', () => {
    const left: HideGripState = { corner: TOP0, leftAt: 100, hovered: null };
    expect(nextHideGripState(left, { kind: 'grip', grip: 'vertical' }, 500)).toEqual({ corner: TOP0, leftAt: null, hovered: 'vertical' });
    expect(nextHideGripState(left, { kind: 'corner', corner: TOP0 }, 500)).toEqual({ corner: TOP0, leftAt: null, hovered: null });
    expect(nextHideGripState(left, { kind: 'corner', corner: BOTTOM2 }, 500)).toEqual({ corner: BOTTOM2, leftAt: null, hovered: null });
    expect(nextHideGripState(left, { kind: 'none' }, 1100)).toBe(HIDE_GRIP_IDLE);
    expect(nextHideGripState(left, { kind: 'grip', grip: 'rotate' }, 1200)).toBe(HIDE_GRIP_IDLE);
    expect(nextHideGripState(HIDE_GRIP_IDLE, { kind: 'none' }, 0)).toBe(HIDE_GRIP_IDLE);
    expect(hideGripTarget(HIDE_GRIP_IDLE, 0)).toBeNull();
    expect(hideGripDeadline(HIDE_GRIP_IDLE)).toBeNull();
    expect(hideGripDeadline({ corner: TOP0, leftAt: null, hovered: null })).toBeNull();
  });
  it('c. 置き場は中心から隅へ向かう外側へ垂直変形 30 px・回転 58 px、向きが決まらなければ画面の上', () => {
    const l = hideGripLayout({ x: 100, y: 100 }, { x: 70, y: 60 });
    expect(l.direction.x).toBeCloseTo(0.6, 12);
    expect(l.direction.y).toBeCloseTo(0.8, 12);
    expect(l.vertical.x).toBeCloseTo(118, 9);
    expect(l.vertical.y).toBeCloseTo(124, 9);
    expect(l.rotate.x).toBeCloseTo(100 + 0.6 * 58, 9);
    expect(l.rotate.y).toBeCloseTo(100 + 0.8 * 58, 9);
    for (const c of [null, { x: 100.5, y: 100.5 }]) expect(hideGripLayout({ x: 100, y: 100 }, c)).toEqual({ direction: { x: 0, y: -1 }, vertical: { x: 100, y: 70 }, rotate: { x: 100, y: 42 } });
    expect(HIDE_GRIP).toMatchObject({ radiusPx: 10, hitPx: 12, verticalOffsetPx: 30, rotateOffsetPx: 58, graceMs: 1000, rotateMinAngleDeg: 10 });
  });
  it('d. 回転の角は反時計回りが正で (−180, 180]、中心から 1 mm 未満は null。浅い視線の足切りは 10° 未満', () => {
    expect(hideRotationAngleDeg([0, 0], [1, 0], [0, 1])).toBeCloseTo(90, 9);
    expect(hideRotationAngleDeg([1, 1], [2, 1], [1, 0])).toBeCloseTo(-90, 9);
    expect(hideRotationAngleDeg([0, 0], [1, 0], [-1, 0])).toBe(180);
    expect(hideRotationAngleDeg([0, 0], [1, -0], [-1, -0])).toBe(180);
    expect(hideRotationAngleDeg([0, 0], [0.0009, 0], [1, 0])).toBeNull();
    expect(hideRotationAngleDeg([0, 0], [1, 0], [0, 0.0009])).toBeNull();
    const s9 = Math.sin((9.9 * Math.PI) / 180);
    const s10 = Math.sin((10.1 * Math.PI) / 180);
    expect(hideRayTooShallow([Math.sqrt(1 - s9 * s9), 0, -s9], 10)).toBe(true);
    expect(hideRayTooShallow([Math.sqrt(1 - s10 * s10), 0, -s10], 10)).toBe(false);
    expect(hideRayTooShallow([1, 0, 0], 0)).toBe(false);
  });
});

describe('UT-8681 底面の垂直変形と面の局所 Z', () => {
  const shape = { ...startCreateSession('N', [0, 0, 0]).shape!, bottom: 0, top: 1 };
  it('a. bottomFromDrag は上面を動かさず底面だけを 0.001 m に丸めて動かし、高さ 0.01 m で止める', () => {
    expect(bottomFromDrag(shape, 0, -0.5)).toMatchObject({ bottom: -0.5, top: 1 });
    expect(bottomFromDrag(shape, 0, 0.30049)).toMatchObject({ bottom: 0.3, top: 1 });
    expect(bottomFromDrag(shape, 0, 5)).toMatchObject({ bottom: 0.99, top: 1 });
    expect(bottomFromDrag(shape, 0, 5).vertices).toBe(shape.vertices);
    expect(topFromDrag(shape, 1, -5)).toMatchObject({ bottom: 0, top: 0.01 });
  });
  it('b. hideFaceZ は底面なら下、上面なら上', () => {
    expect(hideFaceZ({ bottom: -2, top: 3 }, 'bottom')).toBe(-2);
    expect(hideFaceZ({ bottom: -2, top: 3 }, 'top')).toBe(3);
  });
});
