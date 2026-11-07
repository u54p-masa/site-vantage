// 2D フロアマップの回転の角度(詳細設計 §21.4.6・§21.4.11、機能設計 §20.5.13)。設定 panels.map.rotation の形と丸めを main とレンダラで 1 か所に持つ。
// 角度は度で、地図を画面の上で反時計回りに回した量(0 でサイト座標の +y が画面の上)。0.1° に丸め、(−180, 180] に収める。

/** 角度の刻み(度)。 */
export const MAP_ROTATION_STEP_DEG = 0.1;

/** 0.1° に丸めて (−180, 180] に収める。有限でなければ 0。−0 は 0。 */
export function normalizeMapRotation(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  // 刻みの整数で回してから戻すと、0.1 の小数の誤差が残らない。
  let tenths = Math.round(deg / MAP_ROTATION_STEP_DEG) % 3600;
  if (tenths <= -1800) tenths += 3600;
  else if (tenths > 1800) tenths -= 3600;
  return tenths === 0 ? 0 : tenths / 10;
}

/** 設定の値として受けられるか(有限で、丸めた値そのもの)。 */
export function isMapRotation(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && normalizeMapRotation(v) === v;
}
