// 当たる範囲の重ね表示の画素(詳細設計 §73.15.3。単体試験仕様 test-unit/mask-5.yml の UT-9583〜UT-9585)。
// 色の決まりは bundle-editor の overlay-layer.ts を写したもの。純粋な関数なので、小さな区分を作って画素を直に見る。
import { describe, expect, it } from 'vitest';
import type { Volume } from '../../../src/shared/be-core.ts';
import type { MaskOverlayRect, MaskOverlayValue } from '../../../src/shared/mask-service-api.ts';
import { newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import { MASK_OVERLAY_EDITING_RGB, MASK_OVERLAY_NONE_RGB, MASK_OVERLAY_OTHER_RGB, type OverlayPaint, overlayPaints, overlayPixels } from '../../../src/renderer/view/pano-overlay-pixels.ts';

const rect = (x: number, y: number, width: number, rows: readonly (readonly number[])[], face = 0): MaskOverlayRect => ({ face, x, y, width, height: rows.length, classes: Uint8Array.from(rows.flat()) });
const value = (width: number, height: number, volumes: MaskOverlayValue['volumes'], format: 'equirect' | 'cubemap' = 'equirect', invalid: readonly string[] = []): MaskOverlayValue => ({ imageId: 1000001, format, width, height, volumes, invalid });
const BLUE: OverlayPaint = { id: 'a', rgb: [77, 148, 255], edgeOnly: false };
/** 画素 (x, y) の RGBA。 */
const px = (plane: Uint8ClampedArray, width: number, x: number, y: number): number[] => [...plane.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const alphas = (plane: Uint8ClampedArray, width: number, height: number): number[][] => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => plane[(y * width + x) * 4 + 3]!));

describe('UT-9583 見えている所は中 0.35・縁 0.9、隠れている所は中 0.1・縁 0.5(縁は上下左右の隣と区分が違う画素。矩形の外は 0)。範囲の外は透明', () => {
  it('UT-9583 a. 5 × 5 の見えている塊: 外周が縁、中の 3 × 3 は中。矩形の外の画素は透明', () => {
    const ones = Array.from({ length: 5 }, () => [1, 1, 1, 1, 1]);
    const [plane] = overlayPixels(value(8, 6, [{ id: 'a', rects: [rect(1, 1, 5, ones)] }]), [BLUE]);
    const e = Math.round(0.9 * 255);
    const i = Math.round(0.35 * 255);
    expect(alphas(plane!, 8, 6)).toEqual([
      [0, 0, 0, 0, 0, 0, 0, 0],
      [0, e, e, e, e, e, 0, 0],
      [0, e, i, i, i, e, 0, 0],
      [0, e, i, i, i, e, 0, 0],
      [0, e, i, i, i, e, 0, 0],
      [0, e, e, e, e, e, 0, 0],
    ]);
    expect(px(plane!, 8, 3, 3)).toEqual([77, 148, 255, i]);
    expect(px(plane!, 8, 0, 0)).toEqual([0, 0, 0, 0]);
  });
  it('UT-9583 b. 隠れている所(区分 2)は中 0.1・縁 0.5。見えている所との境も縁', () => {
    const rows = [
      [2, 2, 2, 1],
      [2, 2, 2, 1],
      [2, 2, 2, 1],
    ];
    const [plane] = overlayPixels(value(4, 3, [{ id: 'a', rects: [rect(0, 0, 4, rows)] }]), [BLUE]);
    const h = Math.round(0.5 * 255);
    const hi = Math.round(0.1 * 255);
    const e = Math.round(0.9 * 255);
    expect(alphas(plane!, 4, 3)).toEqual([
      [h, h, h, e],
      [h, hi, h, e],
      [h, h, h, e],
    ]);
  });
});

describe('UT-9584 方式「なし」(edgeOnly)は縁だけを 0.8 で描く。2 つの区画が重なる画素は濃い方。塗り方の無い・invalid の区画は描かない', () => {
  it('UT-9584 a. edgeOnly', () => {
    const ones = Array.from({ length: 3 }, () => [1, 1, 1]);
    const [plane] = overlayPixels(value(3, 3, [{ id: 'n', rects: [rect(0, 0, 3, ones)] }]), [{ id: 'n', rgb: [170, 170, 170], edgeOnly: true }]);
    const o = Math.round(0.8 * 255);
    expect(alphas(plane!, 3, 3)).toEqual([
      [o, o, o],
      [o, 0, o],
      [o, o, o],
    ]);
    expect(px(plane!, 3, 0, 0)).toEqual([170, 170, 170, o]);
  });
  it('UT-9584 b. 重なり: 濃い方の色と濃さ(後から薄い方を塗っても替わらない・同じ濃さは先の方)', () => {
    const ones = Array.from({ length: 3 }, () => [1, 1, 1]);
    const orange: OverlayPaint = { id: 'b', rgb: [255, 140, 26], edgeOnly: false };
    // a は (0,0)〜(2,2)、b は (1,1)〜(3,3)。(2,2) は a の縁(0.9)と b の中(0.35)→ a。(1,1) は a の中と b の縁 → b。(2,1) は両方の縁 → 先の a。
    const v = value(4, 4, [
      { id: 'a', rects: [rect(0, 0, 3, ones)] },
      { id: 'b', rects: [rect(1, 1, 3, ones)] },
    ]);
    const [plane] = overlayPixels(v, [BLUE, orange]);
    expect(px(plane!, 4, 2, 2)).toEqual([77, 148, 255, Math.round(0.9 * 255)]);
    expect(px(plane!, 4, 1, 1)).toEqual([255, 140, 26, Math.round(0.9 * 255)]);
    expect(px(plane!, 4, 2, 1)).toEqual([77, 148, 255, Math.round(0.9 * 255)]);
    expect(px(plane!, 4, 3, 3)).toEqual([255, 140, 26, Math.round(0.9 * 255)]);
  });
  it('UT-9584 c. 塗り方の無い区画・invalid の区画・段の外へはみ出す画素は描かない', () => {
    const ones = [[1, 1]];
    const [plane] = overlayPixels(value(4, 2, [{ id: 'a', rects: [rect(3, 1, 2, ones)] }, { id: 'z', rects: [rect(0, 0, 2, ones)] }, { id: 'x', rects: [rect(0, 1, 2, ones)] }], 'equirect', ['x']), [BLUE, { ...BLUE, id: 'x' }]);
    expect(alphas(plane!, 4, 2)).toEqual([
      [0, 0, 0, 0],
      [0, 0, 0, Math.round(0.9 * 255)],
    ]);
  });
});

describe('UT-9585 キューブは面ごとに 6 枚(一辺 × 一辺)。overlayPaints は編集中の区画を橙、ほかを青、方式「なし」を灰の縁だけにする', () => {
  it('UT-9585 a. キューブの面', () => {
    const faces = overlayPixels(value(4, 4, [{ id: 'a', rects: [rect(1, 2, 1, [[1]], 3), rect(0, 0, 1, [[2]], 5)] }], 'cubemap'), [BLUE]);
    expect(faces).toHaveLength(6);
    for (const f of faces) expect(f.length).toBe(4 * 4 * 4);
    expect(px(faces[3]!, 4, 1, 2)).toEqual([77, 148, 255, Math.round(0.9 * 255)]);
    expect(px(faces[5]!, 4, 0, 0)).toEqual([77, 148, 255, Math.round(0.5 * 255)]);
    for (const f of [0, 1, 2, 4]) expect(faces[f]!.every((b) => b === 0), String(f)).toBe(true);
    // 正距円筒は 1 枚(幅 × 高さ)。
    expect(overlayPixels(value(8, 4, []), [])).toEqual([new Uint8ClampedArray(8 * 4 * 4)]);
  });
  it('UT-9585 b. overlayPaints', () => {
    const shape: MaskShape = { kind: 'rect', origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 1 };
    const a: Volume = newMaskVolume('a', 'a', shape);
    const b: Volume = newMaskVolume('b', 'b', shape);
    const n: Volume = { ...newMaskVolume('n', 'n', shape), panorama: { method: 'none' } };
    expect(overlayPaints([a, b, n], 'b')).toEqual([
      { id: 'a', rgb: MASK_OVERLAY_OTHER_RGB, edgeOnly: false },
      { id: 'b', rgb: MASK_OVERLAY_EDITING_RGB, edgeOnly: false },
      { id: 'n', rgb: MASK_OVERLAY_NONE_RGB, edgeOnly: true },
    ]);
    // 編集中でも方式「なし」は灰。色は統合の計画の決めた値(編集中はマスクの輪郭の橙 0xff8c1a)。
    expect(overlayPaints([n], 'n')[0]!.rgb).toEqual([170, 170, 170]);
    expect(MASK_OVERLAY_EDITING_RGB).toEqual([0xff, 0x8c, 0x1a]);
    expect(MASK_OVERLAY_OTHER_RGB).toEqual([77, 148, 255]);
  });
});
