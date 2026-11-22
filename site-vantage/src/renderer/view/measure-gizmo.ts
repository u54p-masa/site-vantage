// 選んだ計測の全体の移動・水平の回転のギズモ(詳細設計 §13.18.2、規則の正は機能設計 §12.18.1)。3D モデルのギズモ(TransformGizmo)を代理の物に付けて流用する。
// ギズモは移動のモードに水平の回転の円弧を添えた形だけを使う(横・縦の種類の面を保つため、傾ける回転は出さない)。動かしている間は写しを描き、離したときに 1 回だけ保存する。
import { type Camera, Object3D, Quaternion, Vector3 } from 'three';
import type { MeasurePoint, Measurement } from '../../shared/measure.ts';
import { type ClaimPress, type PointerClaim, isPlainLeft } from './cloud-navigator.ts';
import { measureCenter, rotateMeasurement, translateMeasurement, withinLimits } from './measure-edit.ts';
import type { GizmoAxis, TransformGizmo } from './model3d/gizmo.ts';

export interface MeasureGizmoDeps {
  readonly gizmo: Pick<TransformGizmo, 'attach' | 'detach' | 'update' | 'hitTest' | 'hover' | 'begin' | 'drag' | 'end' | 'cancel' | 'target' | 'hoveredAxis' | 'onChange' | 'space' | 'axes' | 'moveWithRotate'>;
  /** ギズモを出す計測(選んでいて表示を入れ、道具を選んでいない。無ければ null)。呼ぶたびに読む。 */
  target(): Measurement | null;
  camera(): Camera;
  size(): { readonly width: number; readonly height: number };
  /** 動かしている間の写し(null で戻す)。 */
  preview(m: Measurement | null): void;
  /** 離したときの計測(動かしていれば 1 回)。 */
  commit(m: Measurement): void;
  requestRender(): void;
}

interface Drag {
  readonly m0: Measurement;
  readonly center: MeasurePoint;
  readonly rotate: boolean;
  readonly position0: Vector3;
  readonly quaternion0: Quaternion;
  /** 最後に当てた写し(押した時のままなら m0)。 */
  current: Measurement;
}

/** 鉛直の軸のまわりの回転だけを持つ四元数の角(rad。上から見て反時計回りが正)。 */
export function yawOf(q: { readonly z: number; readonly w: number }): number {
  return 2 * Math.atan2(q.z, q.w);
}

export class MeasureGizmoInput implements PointerClaim {
  readonly #deps: MeasureGizmoDeps;
  /** ギズモを付ける代理の物(シーンに入れない)。位置は計測の点の重心。 */
  readonly proxy = new Object3D();
  #drag: Drag | null = null;
  /** 控えた移動(描く前に高々 1 回当てる)。 */
  #pending: { readonly x: number; readonly y: number } | null = null;

  constructor(deps: MeasureGizmoDeps) {
    this.#deps = deps;
    deps.gizmo.onChange = () => this.#changed();
  }

  get dragging(): boolean {
    return this.#drag !== null;
  }

  /** ギズモを付けている計測(試験の口)。 */
  get targetId(): string | null {
    return this.#deps.gizmo.target === null ? null : (this.#drag?.m0.id ?? this.#deps.target()?.id ?? null);
  }

  down(x: number, y: number, _time: number, press: ClaimPress): boolean {
    if (!isPlainLeft(press) || this.#deps.gizmo.target === null) return false;
    const m = this.#deps.target();
    if (m === null) return false;
    const { width, height } = this.#deps.size();
    const camera = this.#deps.camera();
    const axis = this.#deps.gizmo.hitTest({ x, y, width, height }, camera);
    if (axis === null) return false;
    const center = measureCenter(m.points);
    this.#place(center);
    if (!this.#deps.gizmo.begin(axis, { x, y, width, height }, camera)) return false;
    this.#drag = { m0: m, center, rotate: axis === 'rz', position0: this.proxy.position.clone(), quaternion0: this.proxy.quaternion.clone(), current: m };
    this.#deps.requestRender();
    return true;
  }

  move(x: number, y: number): void {
    if (this.#drag === null) return;
    this.#pending = { x, y };
    this.#deps.requestRender();
  }

  up(): void {
    this.#flush();
    const d = this.#drag;
    if (d === null) return;
    this.#drag = null;
    const moved = this.#deps.gizmo.end();
    this.#deps.preview(null);
    if (moved && d.current !== d.m0) this.#deps.commit(d.current);
    this.#deps.requestRender();
  }

  cancel(): void {
    this.#revert();
  }

  passCancel(): void {
    // 取らなかった押下は何もしない。
  }

  hover(x: number | null, y: number | null): void {
    const gizmo = this.#deps.gizmo;
    if (this.#drag !== null) return;
    let axis: GizmoAxis | null = null;
    if (x !== null && y !== null && gizmo.target !== null) {
      const { width, height } = this.#deps.size();
      axis = gizmo.hitTest({ x, y, width, height }, this.#deps.camera());
    }
    if (axis !== gizmo.hoveredAxis) {
      gizmo.hover(axis);
      this.#deps.requestRender();
    }
  }

  click(): void {
    // クリックは計測の選び・点の置きへ渡す。
  }

  /** ドラッグ中の Escape は押した時の位置へ戻してやめる。 */
  key(code: string): boolean {
    if (this.#drag === null || code !== 'Escape') return false;
    this.#revert();
    return true;
  }

  lookDelayPx(): number {
    return 0;
  }

  /** 描く前: 控えた移動を当て、ギズモの付け外しと追従。 */
  prepareFrame(): void {
    this.#flush();
    const gizmo = this.#deps.gizmo;
    const m = this.#drag?.current ?? this.#deps.target();
    if (m === null || m.points.length === 0) {
      if (this.#drag !== null) this.#revert();
      if (gizmo.target !== null) gizmo.detach();
      return;
    }
    if (this.#drag === null) this.#place(measureCenter(m.points));
    gizmo.space = 'world';
    if (gizmo.axes !== null) gizmo.axes = null;
    gizmo.moveWithRotate = true;
    gizmo.attach(this.proxy, 'translate');
    gizmo.update(this.#deps.camera());
  }

  #place(p: MeasurePoint): void {
    this.proxy.position.set(p[0], p[1], p[2]);
    this.proxy.quaternion.identity();
    this.proxy.scale.set(1, 1, 1);
    this.proxy.updateMatrixWorld(true);
  }

  #flush(): void {
    const p = this.#pending;
    this.#pending = null;
    if (p !== null && this.#drag !== null) this.#deps.gizmo.drag(p.x, p.y);
  }

  /** ギズモが代理を動かした: 押した時の計測から求め直して写しにする(座標が上限を超えるなら前の写しのまま)。 */
  #changed(): void {
    const d = this.#drag;
    if (d === null) return;
    let next: Measurement;
    if (d.rotate) {
      const rel = this.proxy.quaternion.clone().multiply(d.quaternion0.clone().invert());
      next = rotateMeasurement(d.m0, d.center, yawOf(rel));
    } else {
      const p = this.proxy.position;
      next = translateMeasurement(d.m0, [p.x - d.position0.x, p.y - d.position0.y, p.z - d.position0.z]);
    }
    if (!withinLimits(next)) return;
    d.current = next;
    this.#deps.preview(next);
    this.#deps.requestRender();
  }

  #revert(): void {
    this.#pending = null;
    const d = this.#drag;
    if (d === null) return;
    this.#drag = null;
    this.#deps.gizmo.cancel();
    this.#deps.preview(null);
    this.#place(d.center);
    this.#deps.requestRender();
  }
}
