// パノラマのマスクの置き方の状態機械(詳細設計 §73.20。単体試験仕様 test-unit/mask-7.yml の UT-9657〜UT-9660、mask-8.yml の UT-9999)。
import { describe, expect, it } from 'vitest';
import type { Point2 } from '../../../src/shared/be-core.ts';
import { MASK_PANO_MAX_POINTS } from '../../../src/shared/mask-pano.ts';
import { PANO_MASK_CLOSE_PX, stepPanoMaskTool, type PanoMaskDraft, type PanoMaskToolEvent } from '../../../src/renderer/view/pano-mask-tool.ts';

const click = (at: Point2, o: Partial<Extract<PanoMaskToolEvent, { type: 'click' }>> = {}): PanoMaskToolEvent => ({ type: 'click', at, onFirst: false, time: 1000, x: 100, y: 100, ...o });
const RECT_BEFORE: PanoMaskDraft = { kind: 'rect', phase: 'before' };
const POLY0: PanoMaskDraft = { kind: 'polygon', points: [] };
const poly = (...points: Point2[]): PanoMaskDraft => ({ kind: 'polygon', points });
const TRI: Point2[] = [[0, 0], [0, 10], [10, 5]];

describe('UT-9657 矩形の置き方', () => {
  it('a. 2 回のクリックで placed になり before に戻る', () => {
    const r1 = stepPanoMaskTool(RECT_BEFORE, click([10, 20]), null);
    expect(r1.draft).toEqual({ kind: 'rect', phase: 'corner', first: [10, 20] });
    expect(r1.placed).toBeUndefined();
    const r2 = stepPanoMaskTool(r1.draft, click([30, 50], { time: 2000 }), null);
    expect(r2.placed).toEqual({ type: 'rect', latMin: 10, latMax: 30, lonMin: 20, lonMax: 50 });
    expect(r2.draft).toEqual(RECT_BEFORE);
  });
  it('b. 2 回目が 0.2° 未満なら tooSmall で corner のまま', () => {
    const d: PanoMaskDraft = { kind: 'rect', phase: 'corner', first: [10, 20] };
    const r = stepPanoMaskTool(d, click([10.1, 50]), null);
    expect(r.rejected).toBe('tooSmall');
    expect(r.placed).toBeUndefined();
    expect(r.draft).toEqual(d);
  });
  it('c. 経度は (-180, 180] に畳んで持つ', () => {
    const r = stepPanoMaskTool(RECT_BEFORE, click([0, -180]), null);
    expect(r.draft).toEqual({ kind: 'rect', phase: 'corner', first: [0, 180] });
  });
  it('d. Backspace で before へ、before の Backspace は何もしない', () => {
    const d: PanoMaskDraft = { kind: 'rect', phase: 'corner', first: [10, 20] };
    expect(stepPanoMaskTool(d, { type: 'key', code: 'Backspace' }, null).draft).toEqual(RECT_BEFORE);
    expect(stepPanoMaskTool(RECT_BEFORE, { type: 'key', code: 'Backspace' }, null)).toEqual({ draft: RECT_BEFORE });
  });
});

describe('UT-9658 多角形の置き方(点を足す・閉じる)', () => {
  it('a. クリックで点を足し、経度を畳む', () => {
    const r = stepPanoMaskTool(POLY0, click([1, 190]), null);
    expect(r.draft).toEqual(poly([1, -170]));
  });
  it('b. 3 点の後の onFirst クリックで閉じる。2 点では閉じず点を足す', () => {
    const r = stepPanoMaskTool(poly(...TRI), click([0, 0], { onFirst: true }), null);
    expect(r.placed).toEqual({ type: 'polygon', points: TRI });
    expect(r.draft).toEqual(POLY0);
    const r2 = stepPanoMaskTool(poly([0, 0], [0, 10]), click([10, 5], { onFirst: true }), null);
    expect(r2.placed).toBeUndefined();
    expect(r2.draft).toEqual(poly([0, 0], [0, 10], [10, 5]));
  });
  it('c. Enter で閉じる。2 点では何も起きない', () => {
    const r = stepPanoMaskTool(poly(...TRI), { type: 'key', code: 'Enter' }, null);
    expect(r.placed).toEqual({ type: 'polygon', points: TRI });
    expect(r.draft).toEqual(POLY0);
    const d = poly([0, 0], [0, 10]);
    expect(stepPanoMaskTool(d, { type: 'key', code: 'Enter' }, null)).toEqual({ draft: d });
  });
  it('d. ダブルクリックの 2 回目は点を足さずに閉じる(3 点以上)。2 点なら点を足さず何もしない', () => {
    const last = { time: 900, x: 100, y: 100 };
    const r = stepPanoMaskTool(poly(...TRI), click([10, 5], { time: 1100, x: 101, y: 100 }), last);
    expect(r.placed).toEqual({ type: 'polygon', points: TRI });
    expect(r.draft).toEqual(POLY0);
    const d = poly([0, 0], [0, 10]);
    const r2 = stepPanoMaskTool(d, click([0, 10], { time: 1100 }), last);
    expect(r2.draft).toEqual(d);
    expect(r2.placed).toBeUndefined();
    // 間隔が長ければ二重クリックではない
    const r3 = stepPanoMaskTool(poly(...TRI), click([20, 5], { time: 1500 }), last);
    expect(r3.placed).toBeUndefined();
    expect(r3.draft).toEqual(poly(...TRI, [20, 5]));
  });
  it('e. 最後の点と同じ位置のクリックは点を足さない', () => {
    const d = poly(...TRI);
    expect(stepPanoMaskTool(d, click([10, 5]), null)).toEqual({ draft: d });
  });
  it('f. dblclick の事象も 3 点以上なら閉じる', () => {
    expect(stepPanoMaskTool(poly(...TRI), { type: 'dblclick' }, null).placed).toEqual({ type: 'polygon', points: TRI });
    const d = poly([0, 0], [0, 10]);
    expect(stepPanoMaskTool(d, { type: 'dblclick' }, null)).toEqual({ draft: d });
  });
  it('g. 閉じる半径は 8 px', () => {
    expect(PANO_MASK_CLOSE_PX).toBe(8);
  });
});

describe('UT-9659 多角形の断り', () => {
  it('a. 65 点目は limit で足さない', () => {
    const pts: Point2[] = Array.from({ length: MASK_PANO_MAX_POINTS }, (_, i) => {
      const a = (i / MASK_PANO_MAX_POINTS) * 2 * Math.PI;
      return [20 * Math.sin(a), 20 * Math.cos(a)] as Point2;
    });
    const d = poly(...pts);
    const r = stepPanoMaskTool(d, click([30, 30]), null);
    expect(r.rejected).toBe('limit');
    expect(r.draft).toBe(d);
  });
  it('b. 自己交差の点は selfIntersect で足さない', () => {
    const d = poly([0, 0], [0, 10], [10, 10]);
    const r = stepPanoMaskTool(d, click([-5, 5]), null);
    expect(r.rejected).toBe('selfIntersect');
    expect(r.draft).toBe(d);
  });
  it('c. 継ぎ目を跨ぐ並びは経度をほどいて見る(交差しなければ足せる)', () => {
    const d = poly([0, 170], [0, -170], [10, -170]);
    const r = stepPanoMaskTool(d, click([10, 170]), null);
    expect(r.rejected).toBeUndefined();
    expect(r.draft).toEqual(poly([0, 170], [0, -170], [10, -170], [10, 170]));
  });
  it('d. 極を囲む並びは Enter で pole となり閉じない', () => {
    const d = poly([80, 0], [80, 120], [80, -120]);
    const r = stepPanoMaskTool(d, { type: 'key', code: 'Enter' }, null);
    expect(r.rejected).toBe('pole');
    expect(r.placed).toBeUndefined();
    expect(r.draft).toBe(d);
  });
});

describe('UT-9660 Backspace・Esc・panoChanged', () => {
  it('a. Backspace は最後の点を消し、0 点で空の多角形になる', () => {
    expect(stepPanoMaskTool(poly(...TRI), { type: 'key', code: 'Backspace' }, null).draft).toEqual(poly(TRI[0]!, TRI[1]!));
    expect(stepPanoMaskTool(poly([1, 1]), { type: 'key', code: 'Backspace' }, null).draft).toEqual(POLY0);
    expect(stepPanoMaskTool(POLY0, { type: 'key', code: 'Backspace' }, null).draft).toEqual(POLY0);
  });
  it('b. Esc は quit(下書きは捨てる)', () => {
    expect(stepPanoMaskTool(poly(...TRI), { type: 'key', code: 'Escape' }, null)).toEqual({ draft: POLY0, quit: true });
    expect(stepPanoMaskTool({ kind: 'rect', phase: 'corner', first: [1, 1] }, { type: 'key', code: 'Escape' }, null)).toEqual({ draft: RECT_BEFORE, quit: true });
    expect(stepPanoMaskTool(RECT_BEFORE, { type: 'key', code: 'Escape' }, null).quit).toBe(true);
  });
  it('c. panoChanged は点があれば discarded、無ければ何も起きない', () => {
    expect(stepPanoMaskTool(poly(...TRI), { type: 'panoChanged' }, null)).toEqual({ draft: POLY0, discarded: true });
    expect(stepPanoMaskTool({ kind: 'rect', phase: 'corner', first: [1, 1] }, { type: 'panoChanged' }, null)).toEqual({ draft: RECT_BEFORE, discarded: true });
    expect(stepPanoMaskTool(POLY0, { type: 'panoChanged' }, null)).toEqual({ draft: POLY0 });
    expect(stepPanoMaskTool(RECT_BEFORE, { type: 'panoChanged' }, null)).toEqual({ draft: RECT_BEFORE });
  });
});

describe('UT-9999 置き方の試験の穴: 自己交差かつ極を囲む形を閉じる・矩形の形の確かめの枝・矩形での onFirst・矩形の 2 回目がダブルクリックの間に入るとき', () => {
  it('a. 極を囲む並びは足す途中で自己交差を見ずに受け、閉じるときに pole で断る(自己交差でもある形)', () => {
    let d: PanoMaskDraft = POLY0;
    for (const p of [[80, 0], [70, 100], [80, 90], [80, -120]] as Point2[]) {
      const r = stepPanoMaskTool(d, click(p, { time: 0 }), null);
      expect(r.rejected, JSON.stringify(p)).toBeUndefined();
      d = r.draft;
    }
    expect(d).toEqual(poly([80, 0], [70, 100], [80, 90], [80, -120]));
    for (const e of [{ type: 'key', code: 'Enter' }, { type: 'dblclick' }, click([80, 0], { onFirst: true, time: 5000 })] as PanoMaskToolEvent[]) {
      const r = stepPanoMaskTool(d, e, null);
      expect(r.rejected, e.type).toBe('pole');
      expect(r.placed).toBeUndefined();
      expect(r.draft).toBe(d);
    }
  });
  it('b. 矩形の 2 点が幅を満たしても形の確かめ(maskPanoProblem)に外れれば、その理由で corner のまま', () => {
    const d: PanoMaskDraft = { kind: 'rect', phase: 'corner', first: [0, 0] };
    const r = stepPanoMaskTool(d, click([95, 10]), null);
    expect(r.rejected).toBe('tooSmall');
    expect(r.placed).toBeUndefined();
    expect(r.draft).toBe(d);
  });
  it('c. 矩形は onFirst を見ない(1 点目の印の上の 2 回目も隅として置く)', () => {
    const d: PanoMaskDraft = { kind: 'rect', phase: 'corner', first: [0, 0] };
    expect(stepPanoMaskTool(RECT_BEFORE, click([0, 0], { onFirst: true }), null).draft).toEqual(d);
    expect(stepPanoMaskTool(d, click([10, 10], { onFirst: true }), null).placed).toEqual({ type: 'rect', latMin: 0, latMax: 10, lonMin: 0, lonMax: 10 });
  });
  it('d. 矩形の 2 回目がダブルクリックの間(時間・距離)に入っても、ダブルクリックとして扱わず隅として置く', () => {
    const d: PanoMaskDraft = { kind: 'rect', phase: 'corner', first: [0, 0] };
    const last = { time: 1000, x: 100, y: 100 };
    const r = stepPanoMaskTool(d, click([10, 10], { time: 1100, x: 101, y: 100 }), last);
    expect(r.placed).toEqual({ type: 'rect', latMin: 0, latMax: 10, lonMin: 0, lonMax: 10 });
    // dblclick の事象も矩形では何もしない。
    expect(stepPanoMaskTool(d, { type: 'dblclick' }, null)).toEqual({ draft: d });
  });
});
