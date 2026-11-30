// 区画「マスク」の一覧のパノラマのマスクの行(詳細設計 §73.24.1)。表示の名前・処理の要約・描いたパノラマの欄・開けるかを組み立てる。純粋。
// 並べ替え・絞り込み・チェックは 3D の区画と同じ関数(hide-volume-ui.ts)を使い回す(行は id と name を持つ)。
import { defaultStrengthDeg, type Mask2dPanorama } from '../../shared/be-core.ts';
import type { MaskPanoView } from '../../shared/mask-pano.ts';
import { maskPanoDisplayName } from '../../shared/mask-pano-shape.ts';
import { maskHitRows } from './mask-count-ui.ts';

/** 文言を引く口(I18nService.t と同じ形)。 */
type Translate = (key: string, params?: Record<string, string | number>) => string;

/** 描いたパノラマの欄(§73.24.1)。ok は「データセットの名前 #番号」、missing は bundle に無い(imageId が null)、hidden は表示していないパノラマ。 */
export type MaskPanoPlace = { readonly kind: 'ok'; readonly label: string } | { readonly kind: 'missing' } | { readonly kind: 'hidden' };

export interface MaskPanoRow {
  readonly id: string;
  /** 表示の名前(名前の無いマスクは一覧の順の「パノラマのマスク N」。保存では書かない)。 */
  readonly name: string;
  /** 処理の要約(「ぼかす 1.0°」「べた塗り」)。 */
  readonly summary: string;
  readonly pano: MaskPanoPlace;
  /** 描いたパノラマを開けるか(ダブルクリックと編集を押せるか)。 */
  readonly canOpen: boolean;
}

export interface MaskPanoRowsCtx {
  /** 開けるパノラマの imageId(PanoViewService.panos() の値。非表示と、表示していないデータセットのものを除く)。 */
  readonly shown: ReadonlySet<number>;
  /** データセットの番号と名前(SiteService.datasets())。 */
  readonly datasets: readonly { readonly id: number; readonly label: string }[];
  readonly t: Translate;
}

/** 処理の要約(§73.24.1)。ぼかす・モザイクは強さ(省けば方式の既定)を小数 1 桁の度で添え、べた塗りは方式だけ。 */
export function maskPanoSummary(panorama: Mask2dPanorama, t: Translate): string {
  const method = t(`mask.method.${panorama.method}`);
  if (panorama.method === 'fill') return method;
  const strength = panorama.strengthDeg ?? defaultStrengthDeg(panorama.method);
  return `${method} ${strength.toFixed(1)}°`;
}

/** 描いたパノラマの欄の文(§73.24.1)。 */
export function maskPanoPlaceText(place: MaskPanoPlace, t: Translate): string {
  if (place.kind === 'ok') return place.label;
  return t(place.kind === 'missing' ? 'mask.panoRow.missing' : 'mask.panoRow.hidden');
}

/**
 * パノラマのマスクの行(§73.24.1)。masks は MaskService.masks2d の順(名前の無いマスクの番号はこの順で 1 から)。
 * 欄の名前は 4b の当たるパノラマの一覧(maskHitRows)と同じ書き方で、データセットの行が無ければ mask.attr.hits.dataset を名前にする。
 */
export function maskPanoRows(masks: readonly MaskPanoView[], ctx: MaskPanoRowsCtx): readonly MaskPanoRow[] {
  return masks.map((m, i) => {
    const pano = placeOf(m.imageId, ctx);
    return { id: m.id, name: maskPanoDisplayName(i, m.mask.name, ctx.t), summary: maskPanoSummary(m.mask.panorama, ctx.t), pano, canOpen: pano.kind === 'ok' };
  });
}

function placeOf(imageId: number | null, ctx: MaskPanoRowsCtx): MaskPanoPlace {
  if (imageId === null) return { kind: 'missing' };
  if (!ctx.shown.has(imageId)) return { kind: 'hidden' };
  const [hit] = maskHitRows([imageId], ctx.datasets, ctx.shown, (id) => ctx.t('mask.attr.hits.dataset', { id }));
  return { kind: 'ok', label: hit!.label };
}
