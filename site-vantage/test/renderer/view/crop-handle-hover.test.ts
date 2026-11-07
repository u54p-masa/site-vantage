// 頂点のホバーで出す回転の取っ手の出し入れ(詳細設計 §10.14.3。単体試験仕様 test-unit/crop-gizmo.yml)。
import { describe, expect, it } from 'vitest';
import { ROTATE_GRACE_MS, ROTATE_HOVER_IDLE, nextRotateHover, rotateHoverCorner, rotateHoverDeadline } from '../../../src/renderer/view/crop-handle-hover.ts';

describe('UT-7403 頂点に載せると回転の取っ手を出し、外れてから 1 秒は出し続け、過ぎると消す', () => {
  it('a. 猶予は 1000 ms', () => {
    expect(ROTATE_GRACE_MS).toBe(1000);
  });
  it('b. 載せている間は時刻によらず出し、外れた時刻から 1000 ms 未満は出し、1000 ms で消す', () => {
    const on = nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0);
    expect(on).toEqual({ corner: 3, leftAt: null });
    expect(rotateHoverCorner(on, 1e9)).toBe(3);
    expect(rotateHoverDeadline(on)).toBeNull();
    const off = nextRotateHover(on, null, 100);
    expect(off).toEqual({ corner: 3, leftAt: 100 });
    expect(rotateHoverDeadline(off)).toBe(1100);
    expect(rotateHoverCorner(off, 1099)).toBe(3);
    expect(rotateHoverCorner(off, 1100)).toBeNull();
  });
  it('c. 猶予の間にまた外れても始まりを変えない(同じ状態を返す)', () => {
    const off = nextRotateHover(nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0), null, 100);
    expect(nextRotateHover(off, null, 700)).toBe(off);
  });
  it('d. 出していない間の外れは IDLE のまま。猶予が過ぎた後の外れは IDLE', () => {
    expect(nextRotateHover(ROTATE_HOVER_IDLE, null, 0)).toBe(ROTATE_HOVER_IDLE);
    const off = nextRotateHover(nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0), null, 100);
    expect(nextRotateHover(off, null, 1100)).toBe(ROTATE_HOVER_IDLE);
    expect(rotateHoverDeadline(ROTATE_HOVER_IDLE)).toBeNull();
  });
});

describe('UT-7404 猶予の間に取っ手へ載せると出し続け、別の頂点へ移るとすぐ替え、猶予が過ぎた取っ手は載せても出さない', () => {
  const off = nextRotateHover(nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0), null, 100);
  it('a. 猶予の間に出している頂点の取っ手へ載せる', () => {
    const held = nextRotateHover(off, { kind: 'rotate', corner: 3 }, 600);
    expect(held).toEqual({ corner: 3, leftAt: null });
    expect(rotateHoverCorner(held, 5000)).toBe(3);
    // 載せたままの移動は同じ状態。
    expect(nextRotateHover(held, { kind: 'rotate', corner: 3 }, 700)).toBe(held);
    expect(nextRotateHover(held, { kind: 'corner', corner: 3 }, 700)).toBe(held);
  });
  it('b. 別の頂点へ移るとすぐその頂点で出す', () => {
    expect(nextRotateHover(off, { kind: 'corner', corner: 5 }, 200)).toEqual({ corner: 5, leftAt: null });
  });
  it('c. 出していない頂点の取っ手を指しても外れと同じ。猶予が過ぎた後は IDLE', () => {
    const on = nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0);
    expect(nextRotateHover(on, { kind: 'rotate', corner: 5 }, 50)).toEqual({ corner: 3, leftAt: 50 });
    expect(nextRotateHover(off, { kind: 'rotate', corner: 3 }, 1100)).toBe(ROTATE_HOVER_IDLE);
  });
});

describe('UT-7407 垂直変形の取っ手も回転の取っ手と同じく、猶予の間に載せれば出し続け、出していない頂点の分は外れと同じ', () => {
  const off = nextRotateHover(nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0), null, 100);
  it('a. 出している頂点の垂直変形の取っ手', () => {
    const held = nextRotateHover(off, { kind: 'vertical', corner: 3 }, 600);
    expect(held).toEqual({ corner: 3, leftAt: null });
    // 回転の取っ手と垂直変形の取っ手の間を移っても同じ状態。
    expect(nextRotateHover(held, { kind: 'rotate', corner: 3 }, 700)).toBe(held);
    expect(nextRotateHover(held, { kind: 'vertical', corner: 3 }, 800)).toBe(held);
  });
  it('b. 出していない頂点の垂直変形の取っ手・猶予が過ぎた後', () => {
    const on = nextRotateHover(ROTATE_HOVER_IDLE, { kind: 'corner', corner: 3 }, 0);
    expect(nextRotateHover(on, { kind: 'vertical', corner: 5 }, 50)).toEqual({ corner: 3, leftAt: 50 });
    expect(nextRotateHover(off, { kind: 'vertical', corner: 3 }, 1100)).toBe(ROTATE_HOVER_IDLE);
  });
});
