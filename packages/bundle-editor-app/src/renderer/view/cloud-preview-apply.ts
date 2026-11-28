// 点群のプレビューのノードごとの当て方(詳細設計 §4.53・機能設計 §2.21.2)。ノードの位置(箱の最小の角からの float32)を site_transform でサイト座標へ移し、
// core の CloudPreviewJudge で点ごとに「落とす / 塗る / そのまま」を決め、差し替え用の色の配列と印の配列を作る。元の色の配列は書き換えない。
// CloudView から呼ぶ純粋な関数(three を持たない)。
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, toSite, type CloudPreviewJudge, type SiteTransformValues, type Vec3 } from '@bundle-editor/core/geometry';

/** 点ごとの印(材質の属性 aPreview の値。cloud-material.ts の頂点のシェーダが読む)。 */
export const PREVIEW_MARK = { keep: 0, paint: 1, cut: 2 } as const;

export interface PreviewNodeColors {
  /** 差し替え用の色(各成分 0〜1。落とす点・そのままの点は元の色)。 */
  readonly colors: Float32Array;
  /** 点ごとの印(PREVIEW_MARK)。 */
  readonly marks: Float32Array;
}

/**
 * ノード 1 つの点に判定を当てる。original は元の色の配列(3 成分ずつ)、scale はその値を 0〜1 にする割る数(正規化した 8 ビットは 255)。
 * 落とす点も塗る点も無ければ null(差し替えない)。
 */
export function previewNodeColors(
  positions: ArrayLike<number>,
  min: Vec3,
  transform: SiteTransformValues,
  original: ArrayLike<number>,
  scale: number,
  judge: Pick<CloudPreviewJudge, 'judge'>,
): PreviewNodeColors | null {
  const count = Math.floor(positions.length / 3);
  let colors: Float32Array | null = null;
  let marks: Float32Array | null = null;
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [(positions[i * 3] as number) + min[0], (positions[i * 3 + 1] as number) + min[1], (positions[i * 3 + 2] as number) + min[2]];
    const verdict = judge.judge(toSite(transform, p));
    if (verdict === CLOUD_PREVIEW_KEEP) continue;
    if (colors === null || marks === null) {
      colors = Float32Array.from(original, (v) => v / scale);
      marks = new Float32Array(count);
    }
    if (verdict === CLOUD_PREVIEW_CUT) {
      marks[i] = PREVIEW_MARK.cut;
      continue;
    }
    marks[i] = PREVIEW_MARK.paint;
    colors[i * 3] = ((verdict >> 16) & 0xff) / 255;
    colors[i * 3 + 1] = ((verdict >> 8) & 0xff) / 255;
    colors[i * 3 + 2] = (verdict & 0xff) / 255;
  }
  return colors === null || marks === null ? null : { colors, marks };
}
