// プライマリの視点の四角錐(視錐台。詳細設計 §58.16、機能設計 §58.7)。頂点はカメラの位置、底面は視線の向きに depth 進んだ所の
// 縦 2 depth tan(縦の画角 ÷ 2)・横 × 縦横比の四角。three の Group(稜線・半透明の側面・頂点の球)をペインごとに作り、副ペインの描画にだけ出す。
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, SphereGeometry, type Scene } from 'three';
import { add, direction, rightAxis, scale, upAxis, type CloudCamera, type Vec3 } from './cloud-camera.ts';

/** 色・側面の不透明度・頂点の球の半径(m)・底面の距離の比と範囲(m)。 */
export const SIGHT_FRUSTUM = { color: '#4dd0e1', fillOpacity: 0.15, apexRadius: 0.15, depthRatio: 0.08, depthMin: 1.5, depthMax: 4 } as const;

export interface SightFrustum {
  readonly apex: Vec3;
  /** 底面の 4 隅(左上・右上・右下・左下)。 */
  readonly base: readonly [Vec3, Vec3, Vec3, Vec3];
}

/** 頂点と底面の 4 隅。fov は縦の画角(度。平行投影の間も透視の値)。 */
export function sightFrustum(cam: Pick<CloudCamera, 'position' | 'yaw' | 'pitch' | 'fov'>, aspect: number, depth: number): SightFrustum {
  const d = direction(cam.yaw, cam.pitch);
  const r = rightAxis(cam.yaw);
  const u = upAxis(cam.yaw, cam.pitch);
  const halfH = depth * Math.tan((cam.fov * Math.PI) / 360);
  const halfW = halfH * Math.max(aspect, 1e-6);
  const c = add(cam.position, scale(d, depth));
  const at = (sx: number, sy: number): Vec3 => add(add(c, scale(r, sx * halfW)), scale(u, sy * halfH));
  return { apex: [cam.position[0], cam.position[1], cam.position[2]], base: [at(-1, 1), at(1, 1), at(1, -1), at(-1, -1)] };
}

/** 底面までの距離: ペインの見える高さ(m)× 0.08 を 1.5〜4 m に挟む。 */
export function frustumDepth(viewHeightM: number): number {
  return Math.min(SIGHT_FRUSTUM.depthMax, Math.max(SIGHT_FRUSTUM.depthMin, viewHeightM * SIGHT_FRUSTUM.depthRatio));
}

/** 四角錐の層(深度の判定なしで点群の上に描く)。group は普段は隠し、副ペインの only に入れて描く間だけ出す。 */
export class SightFrustumLayer {
  readonly group = new Group();
  readonly #lines: LineSegments;
  readonly #faces: Mesh;
  readonly #apex: Mesh;

  constructor(scene: Pick<Scene, 'add'>) {
    const color = new Color(SIGHT_FRUSTUM.color);
    this.#lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false }));
    this.#faces = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color, transparent: true, opacity: SIGHT_FRUSTUM.fillOpacity, side: DoubleSide, depthTest: false, depthWrite: false }));
    this.#apex = new Mesh(new SphereGeometry(SIGHT_FRUSTUM.apexRadius, 12, 8), new MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true }));
    for (const o of [this.#faces, this.#lines, this.#apex]) {
      o.frustumCulled = false;
      o.renderOrder = 30;
      this.group.add(o);
    }
    this.group.visible = false;
    scene.add(this.group);
  }

  /** 四角錐を置き直す(群をカメラの位置に置き、頂点は群の原点からの相対)。 */
  update(f: SightFrustum): void {
    const o = f.apex;
    this.group.position.set(o[0], o[1], o[2]);
    this.group.updateMatrixWorld();
    const rel = (p: Vec3): number[] => [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const [a, b, c, d] = f.base.map(rel) as [number[], number[], number[], number[]];
    const z = [0, 0, 0];
    const lines = [z, a, z, b, z, c, z, d, a, b, b, c, c, d, d, a].flat();
    this.#lines.geometry.setAttribute('position', new BufferAttribute(new Float32Array(lines), 3));
    this.#lines.geometry.computeBoundingSphere();
    const faces = [z, a, b, z, b, c, z, c, d, z, d, a].flat();
    this.#faces.geometry.setAttribute('position', new BufferAttribute(new Float32Array(faces), 3));
    this.#faces.geometry.computeBoundingSphere();
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const m of [this.#lines, this.#faces, this.#apex]) {
      m.geometry.dispose();
      (m.material as LineBasicMaterial).dispose();
    }
  }
}
