// 点群から作る奥行きの格子(詳細設計 §17.5.3、機能設計 §16.5.2)。メッシュの worker の中で使う。
// 格子はサイトの軸の 2,048 × 1,024(shared/mesh-grid.ts)なので、パノラマの向きを使わない。画素ごとに最も近い距離 d(float32、無い画素は 0)と
// 点の数(u8、255 で頭打ち)を残す。d がパノラマの位置から 0.5 m 未満か半径を超える点は使わない。
import type { Vec3 } from '../../shared/node-box.ts';
import { GRID_PIXELS, gridIndex, gridPixel } from '../../shared/mesh-grid.ts';

/** パノラマの位置から使わない近さ(m)。 */
export const DEPTH_NEAR_M = 0.5;

export class DepthGridBuilder {
  readonly depth = new Float32Array(GRID_PIXELS);
  readonly count = new Uint8Array(GRID_PIXELS);
  readonly #position: Vec3;
  readonly #radius: number;

  /** position はパノラマの位置(サイト座標・倍精度)、radius は球の半径(m)。 */
  constructor(position: Vec3, radius: number) {
    this.#position = position;
    this.#radius = radius;
  }

  /** サイト座標の 1 点を足す。使ったら真。 */
  add(x: number, y: number, z: number): boolean {
    const vx = x - this.#position[0];
    const vy = y - this.#position[1];
    const vz = z - this.#position[2];
    const d = Math.hypot(vx, vy, vz);
    if (!(d >= DEPTH_NEAR_M) || d > this.#radius) return false;
    const [i, j] = gridPixel([vx, vy, vz]);
    const k = gridIndex(i, j);
    const cur = this.depth[k]!;
    // float32 に丸めた値で比べる(同じ距離の 2 点を同じに数える)。
    if (cur === 0 || d < cur) this.depth[k] = d;
    if (this.count[k]! < 255) this.count[k] = this.count[k]! + 1;
    return true;
  }
}
