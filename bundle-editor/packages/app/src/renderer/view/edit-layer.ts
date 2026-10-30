// 編集の層(詳細設計 §4.27・機能設計 §2.19・§2.20)。ボリュームの辺・面・ハンドルと、パノラマ表示の 2D マスクの輪郭を描く。
// 隠れる辺は深度の比較を逆にした点線でもう 1 度描き、ハンドルは深度を見ずに最後に描く。
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  GreaterDepth,
  Group,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  ShapeUtils,
  Vector2,
  type Scene,
} from 'three';
import { rectPolygon, rotateByQuat, type Mask2d, type Point2, type Quat, type Vec3, type Volume } from '@bundle-editor/core/geometry';
import type { PlacedHandle } from '../edit/handles.ts';
import { latLonDirection, outlineMask2d } from '../edit/pano-mask-raster.ts';

/** 強調色・ほかのボリューム・誤りの色。 */
export const EDIT_COLORS = { accent: 0xff9a2e, other: 0x8fa3bf, invalid: 0xff4040, mask: 0xffd24a } as const;
/** 2D マスクの輪郭を置く半径(背景の球より内側)。 */
const MASK_RADIUS = 40;

export interface EditSceneState {
  readonly mode: 'pano' | 'cloud';
  readonly volumes: readonly Volume[];
  readonly selectedId: string | null;
  /** 輪郭を赤くする下書き(自己交差)。 */
  readonly invalidId: string | null;
  readonly hoverId: string | null;
  /** 今の地点の 2D マスク(パノラマ表示)。 */
  readonly masks2d: readonly Mask2d[];
  readonly pano: { readonly position: Vec3; readonly quaternion: Quat } | null;
  /** 選択中のマスクのハンドルの 3D の位置(サイト座標)。 */
  readonly handles: readonly Vec3[];
  /** 置いている途中の線(サイト座標)。 */
  readonly placing: readonly Vec3[];
  /** プレビューの間は選択中のマスクの輪郭だけを描く。 */
  readonly outlinesOnly: boolean;
}

export function footprintOf(volume: Volume): Point2[] {
  const s = volume.shape;
  return s.type === 'rect' ? rectPolygon([s.center[0], s.center[1]], s.width, s.depth, s.rotationDeg) : s.points.map((p): Point2 => [p[0], p[1]]);
}

/** [緯度, 経度] → パノラマの位置から半径 r のサイト座標の点。 */
export function maskPoint(pano: NonNullable<EditSceneState['pano']>, lat: number, lon: number, r = MASK_RADIUS): Vec3 {
  const d = rotateByQuat(pano.quaternion, latLonDirection(lat, lon));
  return [pano.position[0] + d[0] * r, pano.position[1] + d[1] * r, pano.position[2] + d[2] * r];
}

/** 2D マスクのハンドルの位置([緯度, 経度, 0])をサイト座標へ。 */
export function maskHandlePoints(pano: NonNullable<EditSceneState['pano']>, handles: readonly PlacedHandle[]): Vec3[] {
  return handles.map((h) => maskPoint(pano, h.position[0], h.position[1]));
}

export class EditLayer {
  readonly group = new Group();
  readonly #disposables: { dispose(): void }[] = [];

  constructor(scene: Scene) {
    this.group.renderOrder = 20;
    scene.add(this.group);
  }

  update(state: EditSceneState): void {
    this.#clear();
    for (const v of state.volumes) {
      const selected = v.id === state.selectedId;
      if (state.outlinesOnly && !selected) continue;
      const color = v.id === state.invalidId ? EDIT_COLORS.invalid : selected ? EDIT_COLORS.accent : EDIT_COLORS.other;
      this.#volume(v, color, selected || v.id === state.hoverId, selected && !state.outlinesOnly);
    }
    if (state.mode === 'pano' && state.pano !== null) {
      for (const m of state.masks2d) {
        const selected = m.id === state.selectedId;
        if (state.outlinesOnly && !selected) continue;
        this.#maskOutline(state.pano, m, m.id === state.invalidId ? EDIT_COLORS.invalid : selected ? EDIT_COLORS.accent : EDIT_COLORS.mask);
      }
    }
    if (state.placing.length > 0) this.#polyline(state.placing, EDIT_COLORS.accent);
    if (state.handles.length > 0) this.#handles(state.handles);
  }

  #add(...items: { dispose(): void }[]): void {
    this.#disposables.push(...items);
  }

  #clear(): void {
    for (const c of [...this.group.children]) c.removeFromParent();
    for (const d of this.#disposables.splice(0)) d.dispose();
  }

  #volume(v: Volume, color: number, bold: boolean, fill: boolean): void {
    const poly = footprintOf(v);
    const segs: number[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length] as Point2;
      segs.push(p[0], p[1], v.zBottom, q[0], q[1], v.zBottom, p[0], p[1], v.zTop, q[0], q[1], v.zTop, p[0], p[1], v.zBottom, p[0], p[1], v.zTop);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(segs, 3));
    const solid = new LineBasicMaterial({ color, linewidth: bold ? 2 : 1, transparent: true, opacity: bold ? 1 : 0.8 });
    const dashed = new LineDashedMaterial({ color, dashSize: 0.15, gapSize: 0.1, depthFunc: GreaterDepth, transparent: true, opacity: 0.7 });
    const a = new LineSegments(geometry, solid);
    const b = new LineSegments(geometry, dashed);
    b.computeLineDistances();
    a.renderOrder = b.renderOrder = 20;
    this.group.add(a, b);
    this.#add(geometry, solid, dashed);
    if (!fill) return;
    // 面を強調色の半透明で塗る(底面・上面と側面)。
    const contour = poly.map(([x, y]) => new Vector2(x, y));
    const tris = ShapeUtils.triangulateShape(contour, []);
    const pos: number[] = [];
    for (const z of [v.zBottom, v.zTop]) for (const t of tris) for (const i of t) pos.push(poly[i]![0], poly[i]![1], z);
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length] as Point2;
      pos.push(p[0], p[1], v.zBottom, q[0], q[1], v.zBottom, q[0], q[1], v.zTop, p[0], p[1], v.zBottom, q[0], q[1], v.zTop, p[0], p[1], v.zTop);
    });
    const faces = new BufferGeometry();
    faces.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const material = new MeshBasicMaterial({ color, transparent: true, opacity: 0.15, side: DoubleSide, depthWrite: false });
    const mesh = new Mesh(faces, material);
    mesh.renderOrder = 19;
    this.group.add(mesh);
    this.#add(faces, material);
  }

  #maskOutline(pano: NonNullable<EditSceneState['pano']>, mask: Mask2d, color: number): void {
    const segs: number[] = [];
    for (const edge of outlineMask2d(mask)) {
      for (let i = 0; i + 1 < edge.length; i++) {
        const a = maskPoint(pano, edge[i]![0], edge[i]![1]);
        const b = maskPoint(pano, edge[i + 1]![0], edge[i + 1]![1]);
        segs.push(...a, ...b);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(segs, 3));
    const material = new LineBasicMaterial({ color, depthTest: false, transparent: true });
    const lines = new LineSegments(geometry, material);
    lines.renderOrder = 21;
    this.group.add(lines);
    this.#add(geometry, material);
  }

  #polyline(points: readonly Vec3[], color: number): void {
    const segs: number[] = [];
    for (let i = 0; i + 1 < points.length; i++) segs.push(...points[i]!, ...points[i + 1]!);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(segs, 3));
    const material = new LineBasicMaterial({ color, depthTest: false });
    const lines = new LineSegments(geometry, material);
    lines.renderOrder = 22;
    this.group.add(lines);
    this.#add(geometry, material);
  }

  /** ハンドルは画面で一定の大きさ(20 px)で、深度を見ずに最後に描く。 */
  #handles(points: readonly Vec3[]): void {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points.flatMap((p) => [...p]), 3));
    const material = new PointsMaterial({ color: new Color(EDIT_COLORS.accent), size: 12, sizeAttenuation: false, depthTest: false, transparent: true });
    const handles = new Points(geometry, material);
    handles.renderOrder = 30;
    handles.frustumCulled = false;
    this.group.add(handles);
    this.#add(geometry, material);
  }

  dispose(): void {
    this.#clear();
    this.group.removeFromParent();
  }
}
