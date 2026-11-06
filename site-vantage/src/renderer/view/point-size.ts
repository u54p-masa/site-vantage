// 点の大きさ(詳細設計 §1.5・§7.3・§12.13)。固定 px(範囲の正は SETTINGS_LIMITS)と、IVION の attenuated にそろえた減衰の式。
import { SETTINGS_LIMITS } from '../../shared/bridge-api.ts';

export const POINT_SIZE_MIN_PX = SETTINGS_LIMITS.pointSize.min;
export const POINT_SIZE_MAX_PX = SETTINGS_LIMITS.pointSize.max;

/** 範囲の外と数でない値を丸める(数でなければ下限)。 */
export function clampPointSize(px: number): number {
  if (!Number.isFinite(px)) return POINT_SIZE_MIN_PX;
  return Math.min(POINT_SIZE_MAX_PX, Math.max(POINT_SIZE_MIN_PX, px));
}

/** 点の大きさの方式(詳細設計 §12.13)。 */
export type PointSizeMode = 'fixed' | 'attenuated';
/**
 * 減衰の大きさの値 → 点の幅(m)の割り。IVION の Web のビューワ 12.1.6 の点群の材質は size = 値 ÷ 根の spacing ÷ 23 を渡し、
 * シェーダが size × spacing × projFactor とするので、点の幅は値 ÷ 23 m になる(元は Potree の attenuated_point_size。BSD-2)。
 */
export const ATTENUATED_SIZE_DIVISOR = 23;
/** 減衰で挟む px(CSS の px。画素比を掛ける)。IVION の default_min_point_size・default_max_point_size と同じ。 */
export const ATTENUATED_MIN_PX = 2;
export const ATTENUATED_MAX_PX = 50;

/** 点の幅(m)。 */
export function attenuatedWorldSize(size: number): number {
  return size / ATTENUATED_SIZE_DIVISOR;
}

/**
 * 減衰の点の大きさ(描く面の px): 幅 × 0.5 × 高さ × P11 ÷ 奥行き を [2, 50] × 画素比 に挟む(P11 = 1 ÷ tan(縦の画角 ÷ 2))。
 * heightPx は CSS px、depth はカメラから点までの奥行き(m、正)。シェーダ(cloud-material.ts)と同じ式。
 */
export function attenuatedPointPx(size: number, heightPx: number, fovYDeg: number, depth: number, pixelRatio = 1): number {
  const p11 = 1 / Math.tan((fovYDeg * Math.PI) / 360);
  const px = depth > 0 ? (attenuatedWorldSize(size) * 0.5 * heightPx * pixelRatio * p11) / depth : Number.POSITIVE_INFINITY;
  return Math.min(ATTENUATED_MAX_PX * pixelRatio, Math.max(ATTENUATED_MIN_PX * pixelRatio, px));
}

/**
 * 平行投影の減衰の点の大きさ(描く面の px): 幅 ÷ 画面の 1 px の長さ(= 幅 × 高さ ÷ 見える高さ)を [2, 50] × 画素比 に挟む(IVION の平行投影の attenuated と同じ)。
 * シェーダでは P[1][1] = 2 ÷ orthoHeight なので透視の式の奥行きを 1 にしたものと一致する(詳細設計 §53.11)。
 */
export function orthoAttenuatedPointPx(size: number, heightPx: number, orthoHeight: number, pixelRatio = 1): number {
  const px = orthoHeight > 0 ? (attenuatedWorldSize(size) * heightPx * pixelRatio) / orthoHeight : Number.POSITIVE_INFINITY;
  return Math.min(ATTENUATED_MAX_PX * pixelRatio, Math.max(ATTENUATED_MIN_PX * pixelRatio, px));
}
