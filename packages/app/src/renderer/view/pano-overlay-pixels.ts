// 当たる範囲の重ね表示の画素(詳細設計 §73.15.3)。ヘルパーの区分の矩形から、面ごと(正距円筒は 1 面、キューブは 6 面)の RGBA を作る。純粋。
// 色の決まりは bundle-editor の overlay-layer.ts を写したもの: 見えている所の中 0.35・縁 0.9、隠れている所の中 0.1・縁 0.5(縁は上下左右の隣と
// 区分の違う画素。矩形の外は 0 とみなす)。パノラマの方式が「なし」の区画は縁だけを 0.8 で描く。重なった画素は濃い方(同じ濃さなら先に塗った方)。
import type { Volume } from '../../shared/be-core.ts';
import type { MaskOverlayValue } from '../../shared/mask-service-api.ts';

export type OverlayRgb = readonly [number, number, number];

/** 区画 1 つの塗り方(§73.15.3)。edgeOnly は縁だけ(パノラマの方式が「なし」)。 */
export interface OverlayPaint {
  readonly id: string;
  readonly rgb: OverlayRgb;
  readonly edgeOnly: boolean;
}

/** 編集中の区画の色(マスクの輪郭の橙 MASK_OUTLINE_COLOR と同じ)、ほかの区画の青、方式「なし」の灰(統合の計画の決めた値)。 */
export const MASK_OVERLAY_EDITING_RGB: OverlayRgb = [255, 140, 26];
export const MASK_OVERLAY_OTHER_RGB: OverlayRgb = [77, 148, 255];
export const MASK_OVERLAY_NONE_RGB: OverlayRgb = [170, 170, 170];

/** 濃さ(0〜1)。 */
export const MASK_OVERLAY_ALPHA = { visible: 0.35, visibleEdge: 0.9, hidden: 0.1, hiddenEdge: 0.5, edgeOnly: 0.8 } as const;

/** 区画の列と編集中の区画の id から塗り方を作る(§73.15.3)。方式「なし」は灰の縁だけ、編集中は橙、ほかは青。 */
export function overlayPaints(volumes: readonly Volume[], editingId: string | null): OverlayPaint[] {
  return volumes.map((v) => {
    const none = (v.panorama as { method?: unknown } | undefined)?.method === 'none';
    return { id: v.id, rgb: none ? MASK_OVERLAY_NONE_RGB : v.id === editingId ? MASK_OVERLAY_EDITING_RGB : MASK_OVERLAY_OTHER_RGB, edgeOnly: none };
  });
}

const byte = (alpha: number): number => Math.round(alpha * 255);

/**
 * 面ごと(正距円筒は 1 面、キューブは 6 面)の RGBA(§73.15.3)。大きさは value の width × height(キューブは面の一辺 × 一辺)。
 * 塗り方の無い区画・invalid の区画は描かない。重なった所は濃い方。
 */
export function overlayPixels(value: MaskOverlayValue, paints: readonly OverlayPaint[]): Uint8ClampedArray[] {
  const W = value.width;
  const H = value.format === 'equirect' ? value.height : value.width;
  const faces = Array.from({ length: value.format === 'equirect' ? 1 : 6 }, () => new Uint8ClampedArray(W * H * 4));
  const paintOf = new Map(paints.map((p) => [p.id, p]));
  const invalid = new Set(value.invalid);
  for (const v of value.volumes) {
    const paint = paintOf.get(v.id);
    if (paint === undefined || invalid.has(v.id)) continue;
    const [r, g, b] = paint.rgb;
    for (const rect of v.rects) {
      const plane = faces[rect.face];
      if (plane === undefined) continue;
      const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= rect.width || y >= rect.height ? 0 : (rect.classes[y * rect.width + x] ?? 0));
      for (let y = 0; y < rect.height; y++) {
        const py = rect.y + y;
        if (py < 0 || py >= H) continue;
        for (let x = 0; x < rect.width; x++) {
          const px = rect.x + x;
          const c = at(x, y);
          if (c === 0 || px < 0 || px >= W) continue;
          const edge = at(x - 1, y) !== c || at(x + 1, y) !== c || at(x, y - 1) !== c || at(x, y + 1) !== c;
          let alpha: number;
          if (paint.edgeOnly) {
            if (!edge) continue;
            alpha = MASK_OVERLAY_ALPHA.edgeOnly;
          } else if (c === 1) alpha = edge ? MASK_OVERLAY_ALPHA.visibleEdge : MASK_OVERLAY_ALPHA.visible;
          else alpha = edge ? MASK_OVERLAY_ALPHA.hiddenEdge : MASK_OVERLAY_ALPHA.hidden;
          const a = byte(alpha);
          const o = (py * W + px) * 4;
          if (plane[o + 3]! >= a) continue;
          plane[o] = r;
          plane[o + 1] = g;
          plane[o + 2] = b;
          plane[o + 3] = a;
        }
      }
    }
  }
  return faces;
}
