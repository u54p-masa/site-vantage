// クリックした面の法線の向きの分類(詳細設計 §65.8)。法線は手がかりを作る側(viewport.ts・Model3dController)が求め、ここは分類するだけ。three も Angular も知らない。
import type { Vec3 } from '../../shared/node-box.ts';
import { PHYSICS_FACE_COS } from './physics-constants.ts';

/** 配置のクリックの手がかり(I でなくサイト座標)。 */
export interface DropHint {
  /** 当たった点(サイト座標)。 */
  readonly point: Vec3;
  readonly source: 'cloud' | 'mesh';
  /** 面の法線(単位。カメラの側を向く)。求まらなければ null。 */
  readonly normal: Vec3 | null;
  /** 視線の向き(単位)。 */
  readonly view: Vec3;
}

/** 面の向き。横向きは xy の成分を単位にした向きを持つ。 */
export type FaceKind = { readonly kind: 'up' } | { readonly kind: 'down' } | { readonly kind: 'side'; readonly dir: readonly [number, number] };

/** 単位の法線の z が PHYSICS_FACE_COS 以上で上向き、−PHYSICS_FACE_COS 以下で下向き、他は横向き。null・非有限・xy の成分の無い法線は上向き。 */
export function classifyFace(normal: Vec3 | null): FaceKind {
  if (normal === null || !normal.every(Number.isFinite)) return { kind: 'up' };
  const z = normal[2];
  if (z >= PHYSICS_FACE_COS) return { kind: 'up' };
  if (z <= -PHYSICS_FACE_COS) return { kind: 'down' };
  const h = Math.hypot(normal[0], normal[1]);
  if (!(h > 0)) return { kind: 'up' };
  return { kind: 'side', dir: [normal[0] / h, normal[1] / h] };
}
