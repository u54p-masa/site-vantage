// 点の強調の判定(詳細設計 §4.27・機能設計 §2.19)。ノードの位置(float32 の写し)を箱の最小の角とデータセットの site_transform で
// サイトへ移し、core の pointInPrism で中かを決める。worker(highlight.worker.ts)と試験から呼ぶ純粋な関数。
import { pointInPrism, toSite, type Prism, type SiteTransformValues, type Vec3 } from '@bundle-editor/core/geometry';

/** 点ごとの中かの印(1 が中)。 */
export function insideFlags(positions: Float32Array, min: Vec3, transform: SiteTransformValues, prism: Prism): Uint8Array {
  const count = Math.floor(positions.length / 3);
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [(positions[i * 3] as number) + min[0], (positions[i * 3 + 1] as number) + min[1], (positions[i * 3 + 2] as number) + min[2]];
    if (pointInPrism(prism, toSite(transform, p))) out[i] = 1;
  }
  return out;
}

/** worker への要求と応答。 */
export interface HighlightRequest {
  readonly id: number;
  readonly generation: number;
  readonly positions: Float32Array;
  readonly min: Vec3;
  readonly transform: SiteTransformValues;
  readonly prism: Prism;
}

export interface HighlightResponse {
  readonly id: number;
  readonly generation: number;
  readonly flags: Uint8Array;
}
