// 分ける平面のギズモの代理の配線(詳細設計 §20.5.5、機能設計 §19.8.6)。three のオブジェクトだけを持つ(vitest の数えない対象)。
// 代理の Object3D を平面の点(外接箱の中心 + 法線 × offset)に置き、ドラッグの間は代理の移動を法線へ写した長さを offset に、
// 縦の平面の鉛直の軸の周りの回しを angle に足して BimService.setSplitPlane へ渡す(切り詰めは BimService が行う)。
import { Euler, Object3D, Vector3 } from 'three';
import type { BimObject } from '../../../shared/bim-object-api.ts';
import { sitePlane, type SplitPlaneState } from '../../bim/bim-split-plane.ts';

export class BimSplitView {
  /** ギズモを付ける代理。 */
  readonly proxy = new Object3D();
  #start: { readonly position: Vector3; readonly plane: SplitPlaneState; readonly normal: Vector3 } | null = null;

  /** 平面に合わせて代理を置く(ドラッグの間は置き直さない)。 */
  place(object: BimObject, plane: SplitPlaneState): void {
    if (this.#start !== null) return;
    const p = sitePlane(object.box, plane);
    this.proxy.position.set(p.point[0], p.point[1], p.point[2]);
    this.proxy.quaternion.identity();
    this.proxy.updateMatrixWorld(true);
  }

  /** ドラッグの始め(今の平面を控える)。 */
  begin(object: BimObject, plane: SplitPlaneState): void {
    const p = sitePlane(object.box, plane);
    this.#start = { position: this.proxy.position.clone(), plane, normal: new Vector3(p.normal[0], p.normal[1], p.normal[2]) };
  }

  /** ドラッグの間の新しい offset と angle(移動は法線の 1 軸だけ、回転は縦の平面の z 軸だけを採る)。 */
  drag(): Pick<SplitPlaneState, 'offset' | 'angle'> | null {
    const s = this.#start;
    if (s === null) return null;
    const moved = this.proxy.position.clone().sub(s.position).dot(s.normal);
    const yaw = s.plane.orientation === 'horizontal' ? 0 : new Euler().setFromQuaternion(this.proxy.quaternion, 'ZYX').z;
    return { offset: s.plane.offset + moved, angle: s.plane.angle + yaw };
  }

  /** ドラッグの終わり。 */
  end(): void {
    this.#start = null;
  }

  dragging(): boolean {
    return this.#start !== null;
  }
}
