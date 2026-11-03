// 押したプレートの印の判定(詳細設計 §16.11.4、機能設計 §15.11.5)。純関数で、three のオブジェクトを作る plate-markers.ts と分けて試験で数える。
// 印の画面の四角(面の 4 隅を投影した外接矩形)に 10 px の下限を当て、押した位置を含む四角のうち最も手前(深さの小さい)ものを選ぶ。
// 押してから離すまでの移動が 3 px 以内(§15.10.4 と同じ)のときだけ選ぶ。
import { CLICK_MOVE_PX } from './constants.ts';

/** 印の画面の上の大きさの下限(px)。 */
export const PLATE_MARKER_MIN_PX = 10;

/** 画面へ投影した印の四角(CSS px)。depth はカメラからの奥行き(小さいほど手前)。 */
export interface ScreenPlate {
  readonly id: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly depth: number;
}

/** 下限を当てた四角(中心を保って幅と高さを 10 px まで広げる)。 */
export function withMinSize(p: ScreenPlate, min = PLATE_MARKER_MIN_PX): ScreenPlate {
  const grow = (a: number, b: number): readonly [number, number] => {
    if (b - a >= min) return [a, b];
    const c = (a + b) / 2;
    return [c - min / 2, c + min / 2];
  };
  const [x0, x1] = grow(p.x0, p.x1);
  const [y0, y1] = grow(p.y0, p.y1);
  return { ...p, x0, x1, y0, y1 };
}

/** 押した位置 (x, y) の印の ID。無ければ null。深さが等しければ列の先のものを採る。 */
export function pickPlate(plates: readonly ScreenPlate[], x: number, y: number): string | null {
  let best: ScreenPlate | null = null;
  for (const raw of plates) {
    const p = withMinSize(raw);
    if (x < p.x0 || x > p.x1 || y < p.y0 || y > p.y1) continue;
    if (best === null || p.depth < best.depth) best = p;
  }
  return best === null ? null : best.id;
}

/** 押してから離すまでの移動の最大(px)で、選ぶ押下か。 */
export const isPlateTap = (movedPx: number): boolean => movedPx <= CLICK_MOVE_PX;
