// 再配置の位置と姿勢の純関数(詳細設計 §14.1.3、機能設計 §13.19.3)。
// 移植元は MM cad-relocation-offset.ts(移動量・選択面に合わせるの角)と cad-scene.service.ts の再配置(relocationPlan・水平にする・基準点・同時変形の配り)。
// 対象のオブジェクトを書き換えず、回転と移動量を返す。当てるのは applyRelocation。
import { type Box3, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';

/** 不感帯の幅(m)。移動量の軸ごとに、絶対値がこの値以下の成分は動かさない(MM と同じ)。 */
export const RELOCATION_DEAD_ZONE_M = 0.001;
/** 姿勢補正の回転を「無い」とみなす角度(rad。MM と同じ)。 */
export const RELOCATION_ROTATION_EPSILON_RAD = 1e-6;

export type RelocationAxisLimit = 'vertical' | 'horizontal';
export type RelocationPivot = 'origin' | 'top' | 'bottom' | 'pos-x' | 'neg-x' | 'pos-y' | 'neg-y';

export interface RelocationVectorLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 再配置の設定(操作パネルの再配置の区画)。 */
export interface RelocationSettings {
  readonly limit: RelocationAxisLimit;
  readonly pivot: RelocationPivot;
  /** 水平にする(垂直のみのときだけ効く)。 */
  readonly levelHorizontal: boolean;
  /** 選択面に合わせる(水平のみのときだけ効く)。 */
  readonly alignToFace: boolean;
}

/** 移動量: 目標点 − 基準点に移動制限のマスクを掛け、次に軸ごとの不感帯を掛ける。3 軸とも 0 なら null(MM relocationOffset)。 */
export function relocationOffset(delta: RelocationVectorLike, limit: RelocationAxisLimit): RelocationVectorLike | null {
  let x = delta.x;
  let y = delta.y;
  let z = delta.z;
  if (limit === 'vertical') {
    x = 0;
    y = 0;
  } else {
    z = 0;
  }
  if (Math.abs(x) <= RELOCATION_DEAD_ZONE_M) x = 0;
  if (Math.abs(y) <= RELOCATION_DEAD_ZONE_M) y = 0;
  if (Math.abs(z) <= RELOCATION_DEAD_ZONE_M) z = 0;
  if (x === 0 && y === 0 && z === 0) return null;
  return { x, y, z };
}

/** 選択面に合わせるの Z 軸まわりの角(rad): 基準面の外向きの法線を、押した面の法線の逆向きに正対させる(MM relocationAlignAngle)。 */
export function relocationAlignAngle(faceNormal: RelocationVectorLike, surfaceNormal: RelocationVectorLike): number | null {
  let targetX = -surfaceNormal.x;
  let targetY = -surfaceNormal.y;
  let currentX = faceNormal.x;
  let currentY = faceNormal.y;
  const targetLengthSq = targetX * targetX + targetY * targetY;
  const currentLengthSq = currentX * currentX + currentY * currentY;
  if (targetLengthSq < 1e-6 || currentLengthSq < 1e-6) return null;
  const targetScale = 1 / Math.sqrt(targetLengthSq);
  const currentScale = 1 / Math.sqrt(currentLengthSq);
  targetX *= targetScale;
  targetY *= targetScale;
  currentX *= currentScale;
  currentY *= currentScale;
  const angle = Math.atan2(currentX * targetY - currentY * targetX, currentX * targetX + currentY * targetY);
  if (Math.abs(angle) <= RELOCATION_ROTATION_EPSILON_RAD) return null;
  return angle;
}

/** 四元数の回転角(rad、0〜π)。 */
export function relocationRotationAngle(rotation: Quaternion): number {
  return 2 * Math.atan2(Math.hypot(rotation.x, rotation.y, rotation.z), Math.abs(rotation.w));
}

/** 水平にするの回転(サイト座標で前から掛ける)。局所の Z 軸をサイトの Z 軸へ最短で回す。既に水平なら null。 */
export function levelRotation(quaternion: Quaternion): Quaternion | null {
  const localZ = new Vector3(0, 0, 1).applyQuaternion(quaternion).normalize();
  const rotation = new Quaternion().setFromUnitVectors(localZ, new Vector3(0, 0, 1));
  return relocationRotationAngle(rotation) <= RELOCATION_ROTATION_EPSILON_RAD ? null : rotation;
}

/** 基準点が面(±X・±Y)のとき、その面の外向きの局所の法線。他は null。 */
export function pivotFaceNormal(pivot: RelocationPivot): Vector3 | null {
  switch (pivot) {
    case 'pos-x':
      return new Vector3(1, 0, 0);
    case 'neg-x':
      return new Vector3(-1, 0, 0);
    case 'pos-y':
      return new Vector3(0, 1, 0);
    case 'neg-y':
      return new Vector3(0, -1, 0);
    default:
      return null;
  }
}

/** 選択面に合わせるの回転(サイトの Z 軸まわり)。基準点が面でない・角が閾値以下なら null。 */
export function alignRotation(quaternion: Quaternion, pivot: RelocationPivot, surfaceNormal: RelocationVectorLike): Quaternion | null {
  const local = pivotFaceNormal(pivot);
  if (local === null) return null;
  const angle = relocationAlignAngle(local.applyQuaternion(quaternion), surfaceNormal);
  return angle === null ? null : new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle);
}

/**
 * OBJECT 座標の箱の上の、基準点の局所の点(MM relocationPivotLocalPoint)。上面中心・下面中心の x・y は axisPoint があればそれ、
 * 無ければ箱の中心(スペースクリアは面積の重心を渡す。詳細設計 §62.17.3)。
 */
export function pivotLocalPoint(box: Box3, pivot: RelocationPivot, axisPoint?: { readonly x: number; readonly y: number }): Vector3 {
  const center = box.getCenter(new Vector3());
  const ax = axisPoint?.x ?? center.x;
  const ay = axisPoint?.y ?? center.y;
  switch (pivot) {
    case 'top':
      return new Vector3(ax, ay, box.max.z);
    case 'bottom':
      return new Vector3(ax, ay, box.min.z);
    case 'pos-x':
      return new Vector3(box.max.x, center.y, center.z);
    case 'neg-x':
      return new Vector3(box.min.x, center.y, center.z);
    case 'pos-y':
      return new Vector3(center.x, box.max.y, center.z);
    case 'neg-y':
      return new Vector3(center.x, box.min.y, center.z);
    default:
      return center;
  }
}

/** 再配置の対象 1 つの今の値。 */
export interface RelocationTarget {
  readonly position: Vector3;
  readonly quaternion: Quaternion;
  readonly scale: Vector3;
  /** OBJECT 座標の密な箱(Model3dLayer.localBox。基準点が原点なら要らない。無ければ原点を基準点にする)。 */
  readonly localBox: Box3 | null;
  /** 上面中心・下面中心の局所の x・y(無ければ箱の中心。3D モデルは渡さない)。 */
  readonly axisPoint?: { readonly x: number; readonly y: number };
}

export interface RelocationPlan {
  /** 姿勢補正の回転(サイト座標で前から掛ける)。無ければ null。 */
  readonly rotation: Quaternion | null;
  /** 移動量。無ければ null。 */
  readonly offset: Vector3 | null;
}

/** 基準点のサイト座標(MM computeRelocationPivot)。 */
export function relocationPivotPoint(target: RelocationTarget, pivot: RelocationPivot): Vector3 {
  if (pivot === 'origin' || target.localBox === null) return target.position.clone();
  const m = new Matrix4().compose(target.position, target.quaternion, target.scale);
  return pivotLocalPoint(target.localBox, pivot, target.axisPoint).applyMatrix4(m);
}

/**
 * 移動計画(MM relocationPlan)。姿勢補正は、垂直のみ + 水平にするなら水平にする回転、水平のみ + 選択面に合わせる + 法線ありなら選択面に合わせる回転。
 * 回転後の基準点は `p + R(w0 − p)`(p は外側の位置、w0 は回転前の基準点)で求め、移動量には移動制限のマスクと不感帯を掛ける。対象を書き換えない。
 */
export function relocationPlan(target: RelocationTarget, point: RelocationVectorLike, settings: RelocationSettings, surfaceNormal: RelocationVectorLike | null): RelocationPlan {
  let rotation: Quaternion | null = null;
  if (settings.limit === 'vertical' && settings.levelHorizontal) rotation = levelRotation(target.quaternion);
  else if (settings.limit === 'horizontal' && settings.alignToFace && surfaceNormal !== null) rotation = alignRotation(target.quaternion, settings.pivot, surfaceNormal);
  const pivot = relocationPivotPoint(target, settings.pivot);
  if (rotation !== null) pivot.sub(target.position).applyQuaternion(rotation).add(target.position);
  const offset = relocationOffset({ x: point.x - pivot.x, y: point.y - pivot.y, z: point.z - pivot.z }, settings.limit);
  return { rotation, offset: offset === null ? null : new Vector3(offset.x, offset.y, offset.z) };
}

/**
 * 計画を対象の列へ当てる(MM relocateSingle・relocateTogether)。回転は参照の位置(当てる直前の値)を中心に、参照は自転し他は公転する。
 * 何も動かなければ偽で、対象を書き換えない。
 */
export function applyRelocation(plan: RelocationPlan, reference: Pick<Object3D, 'position'>, targets: readonly Pick<Object3D, 'position' | 'quaternion'>[]): boolean {
  if (plan.rotation === null && plan.offset === null) return false;
  const center = reference.position.clone();
  for (const t of targets) {
    if (plan.rotation !== null) {
      t.quaternion.premultiply(plan.rotation);
      t.position.sub(center).applyQuaternion(plan.rotation).add(center);
    }
    if (plan.offset !== null) t.position.add(plan.offset);
  }
  return true;
}
