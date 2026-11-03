// 点の大きさ(詳細設計 §1.5・§7.3)。固定 px だけで、距離では変えない。範囲の正は SETTINGS_LIMITS。
import { SETTINGS_LIMITS } from '../../shared/bridge-api.ts';

export const POINT_SIZE_MIN_PX = SETTINGS_LIMITS.pointSize.min;
export const POINT_SIZE_MAX_PX = SETTINGS_LIMITS.pointSize.max;

/** 範囲の外と数でない値を丸める(数でなければ下限)。 */
export function clampPointSize(px: number): number {
  if (!Number.isFinite(px)) return POINT_SIZE_MIN_PX;
  return Math.min(POINT_SIZE_MAX_PX, Math.max(POINT_SIZE_MIN_PX, px));
}
