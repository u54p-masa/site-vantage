// 編集の層(詳細設計 §4.27・§4.43・機能設計 §2.17・§2.19・§2.20)。ボリュームの辺・面・ハンドル、パノラマ表示の 2D マスクの輪郭、置いている途中の図形、
// 回転の案内の円を描く。ボリュームの辺は見える所を実線、点群の裏の所を点線の 2 つで、面は点群の裏の所を捨てて描く。裏かは ViewEngine が渡す
// 点群の深度(setCloudDepth。cloud-depth.ts)で決める。パノラマ表示は ViewController が渡す地点の深度(setPanoDepth。pano-depth.ts)で決め、届くまではどこも裏でない。
// 置いている途中の図形・ハンドル・案内の円は transparent・depthTest なしで、高い renderOrder で描く。three は不透明の組を透明の組より先に描き
// (renderOrder は組の中の順だけ)、パノラマの面(PanoNode)は透明の組なので、不透明の線は上から塗られて消えるため。
// 太い線は examples の LineSegments2 + LineMaterial(太さは px)で描き、resolution は setResolution で描く前に合わせる。
// 正距円筒の表示では平面のシーンに 2 つ目の EditLayer を置き、2D マスクの輪郭の持ち上げを状態(liftOutline)で受け、通常の表示の枠(frame)を描く
// (詳細設計 §4.39)。
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
  type CanvasTexture,
  type Object3D,
  type Texture,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { frameOf, fromLocal, rectPolygon, resolveExportSettings, rotateByQuat, type Mask2d, type Point2, type Quat, type Vec3, type Volume } from '@bundle-editor/core/geometry';
import { DRAFT_LOOK, EDIT_COLORS, FRAME_LOOK, GUIDE_LOOK, HANDLE_LOOKS, iconSidePx, VOLUME_LOOK, type PointLook } from '../edit/edit-look.ts';
import type { PlacedHandle } from '../edit/handles.ts';
import { latLonDirection, outlineMask2d } from '../edit/pano-mask-raster.ts';
import { applyCloudDepth, createCloudHideUniforms, FACE_FRAGMENT_SHADER, FACE_VERTEX_SHADER, withCloudHide, type CloudDepth, type DepthOverlay, type HidePart } from './cloud-depth.ts';
import { iconTexture } from './edit-icons.ts';
import { applyPanoDepth, createPanoHideUniforms, panoDepthTexture, withLineHidePos, type PanoDepth } from './pano-depth.ts';

export { EDIT_COLORS };
/** 2D マスクの輪郭を置く半径(背景の球より内側)。 */
const MASK_RADIUS = 40;
/** 描く順(group の中)。ボリュームの面 → 辺(点線 → 実線)→ 2D マスクの輪郭 → 枠(縁取り → 黄の線)→ 置いている途中の図形・案内の円・ハンドル。 */
export const ORDER = { faces: 19, hiddenEdges: 20, edges: 20.5, maskOutline: 21, frameOutline: 30, frame: 31, draftLines: 40, guide: 41, draftPoints: 42, handles: 43 } as const;

/** 置いている途中の図形(サイト座標へ持ち上げたもの。2D の辺は細分済みの折れ線)。 */
export interface DraftScene {
  /** 押した頂点(矩形は 1 つ目の角)。 */
  readonly points: readonly Vec3[];
  /** 閉じられるときの最初の頂点。 */
  readonly closable: Vec3 | null;
  /** 置いた辺(実線の折れ線)。 */
  readonly solid: readonly (readonly Vec3[])[];
  /** 仮の辺・戻る辺・矩形の下書き(破線の折れ線)。 */
  readonly dashed: readonly (readonly Vec3[])[];
  /** 仮の辺・戻る辺を赤で描く。 */
  readonly invalid: boolean;
}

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
  /** 選択中のマスクのハンドル(位置はサイト座標)。 */
  readonly handles: readonly PlacedHandle[];
  /** 置いている途中の図形(無ければ null)。 */
  readonly draft: DraftScene | null;
  /** 回転の案内の円(ボリュームの中心を通る鉛直線を軸にした水平の円。無ければ null)。 */
  readonly guide: { readonly center: Vec3; readonly radius: number } | null;
  /** プレビューの間は選択中のマスクの輪郭だけを描く。 */
  readonly outlinesOnly: boolean;
  /** その点での画面の 1 px のワールドの長さ(破線の長さの換算)。 */
  worldPerPx(p: Vec3): number;
  /**
   * 2D マスクの輪郭(辺ごとの [緯度, 経度] の列)の持ち上げ。無ければ今の地点の球の内側(maskPoint)へ辺ごとに持ち上げる。
   * 正距円筒の表示は平面の写し(unwrap と寄せ、z = 0)を渡す。
   */
  readonly liftOutline?: (edges: readonly (readonly Point2[])[]) => Vec3[][];
  /**
   * 向き axis(サイト座標)を持つハンドル(垂直のボリュームの厚み)の、画面での向きの角(ラジアン。画面の x 右・y 下の atan2)。
   * 視線が軸に沿って向きが決まらなければ null(回さない)。無ければどのハンドルも回さない(§4.58)。
   */
  readonly screenAngle?: (position: Vec3, axis: Vec3) => number | null;
  /** 平面の状態か(正距円筒の表示の平面のシーンに置く層。ボリュームと回転の案内を描かない)。 */
  readonly plane?: boolean;
  /** 通常の表示の今の向きと画角の枠(正距円筒の表示だけ。折れ線の並び)。 */
  readonly frame?: readonly (readonly Vec3[])[] | null;
}

/** 点線の線と隙間の長さ(px)を、その所の 1 px の長さ(ワールド)でワールドの長さへ直して材質へ書く(0 以下なら 1 px = 1 とみなす)。 */
export function setDash(material: Pick<LineMaterial, 'dashSize' | 'gapSize'>, dashPx: number, gapPx: number, worldPerPx: number): void {
  const k = worldPerPx > 0 ? worldPerPx : 1;
  material.dashSize = dashPx * k;
  material.gapSize = gapPx * k;
}

/** ボリュームの形の局所座標の多角形(水平はサイト座標の底面。rect は 4 隅)。 */
export function footprintOf(volume: Volume): Point2[] {
  const s = volume.shape;
  return s.type === 'rect' ? rectPolygon([s.center[0], s.center[1]], s.width, s.depth, s.rotationDeg) : s.points.map((p): Point2 => [p[0], p[1]]);
}

/**
 * 柱の辺(詳細設計 §4.58): 局所座標で、形の各辺の下端・上端の 2 本と、頂点ごとの下端〜上端の 1 本を組み、fromLocal でサイト座標にする。
 * 水平は底面・上面・縦の辺、垂直は奥の面・手前の面・厚みの辺になる。
 */
export function volumeEdgeSegments(volume: Volume): [Vec3, Vec3][] {
  const frame = frameOf(volume);
  const poly = footprintOf(volume);
  const at = (p: Point2, w: number): Vec3 => fromLocal(frame, [p[0], p[1], w]);
  const out: [Vec3, Vec3][] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length] as Point2;
    out.push([at(p, volume.zBottom), at(q, volume.zBottom)], [at(p, volume.zTop), at(q, volume.zTop)], [at(p, volume.zBottom), at(p, volume.zTop)]);
  });
  return out;
}

/** 柱の面の三角形(3 頂点ずつ並べたサイト座標の点)。下端・上端の面は形を三角形に分け、側面は辺ごとに 2 枚。 */
export function volumeFaceTriangles(volume: Volume): Vec3[] {
  const frame = frameOf(volume);
  const poly = footprintOf(volume);
  const at = (p: Point2, w: number): Vec3 => fromLocal(frame, [p[0], p[1], w]);
  const tris = ShapeUtils.triangulateShape(
    poly.map(([x, y]) => new Vector2(x, y)),
    [],
  );
  const out: Vec3[] = [];
  for (const w of [volume.zBottom, volume.zTop]) for (const t of tris) for (const i of t) out.push(at(poly[i] as Point2, w));
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length] as Point2;
    out.push(at(p, volume.zBottom), at(q, volume.zBottom), at(q, volume.zTop), at(p, volume.zBottom), at(q, volume.zTop), at(p, volume.zTop));
  });
  return out;
}

/** 厚みの矢印の画面の角: ハンドルの位置 p0 と法線の向きへ 1 m 進めた点 p1 の画面の位置から atan2(dy, dx)。2 点が 1 px 未満なら null。 */
export function axisScreenAngle(p0: readonly [number, number], p1: readonly [number, number]): number | null {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  return Math.hypot(dx, dy) < 1 ? null : Math.atan2(dy, dx);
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

/** 太い線の点線(線と隙間の長さは px で、描くたびに 1 px の長さで換算し直す)。 */
interface PxDash {
  readonly material: LineMaterial;
  readonly at: Vec3;
  readonly dashPx: number;
  readonly gapPx: number;
}

export class EditLayer implements DepthOverlay {
  readonly group = new Group();
  /** 点群の裏の判定の uniform(ボリュームの辺と面の材質で同じ参照を共有する)。 */
  readonly #hide = createCloudHideUniforms();
  /** 地点の深度の判定の uniform(同じく共有する。詳細設計 §4.72)。 */
  readonly #panoHide = createPanoHideUniforms(resolveExportSettings({}).occlusion.toleranceM);
  #panoTexture: Texture | null = null;
  readonly #pxDashes: PxDash[] = [];
  #worldPerPx: (p: Vec3) => number = () => 0;
  readonly #disposables: { dispose(): void }[] = [];
  readonly #lineMaterials: LineMaterial[] = [];
  /** 形ごとの texture(作り直しをまたいで持ち、dispose で捨てる)。 */
  readonly #icons = new Map<string, CanvasTexture>();
  readonly #resolution = new Vector2(1, 1);

  constructor(scene: Object3D) {
    this.group.renderOrder = 20;
    scene.add(this.group);
  }

  /** 太い線の resolution を画面の大きさ(px)に合わせる(描く前に毎回呼ぶ)。 */
  setResolution(width: number, height: number): void {
    this.#resolution.set(Math.max(1, width), Math.max(1, height));
    for (const m of this.#lineMaterials) m.resolution.copy(this.#resolution);
  }

  /** 点群の深度を受ける(ViewEngine が点群表示で描くたびに呼ぶ。null で判定を切る)。点線の長さもこのとき換算し直す。 */
  setCloudDepth(depth: CloudDepth | null): void {
    applyCloudDepth(this.#hide, depth);
    this.refreshDashes();
  }

  /** 地点の深度を受ける(null で判定を切る。前のテクスチャは捨てる)。 */
  setPanoDepth(depth: PanoDepth | null): void {
    this.#panoTexture?.dispose();
    this.#panoTexture = depth === null ? null : panoDepthTexture(depth.image);
    applyPanoDepth(this.#panoHide, depth, this.#panoTexture);
  }

  /** 地点の深度と比べる余裕(m。export.occlusion.toleranceM)。 */
  setPanoTolerance(toleranceM: number): void {
    this.#panoHide.uPanoTolerance.value = toleranceM;
  }

  /** 点線の長さを今の 1 px の長さで換算し直す(パノラマ表示は setCloudDepth が呼ばれないので、描く前に呼ぶ)。 */
  refreshDashes(): void {
    for (const d of this.#pxDashes) setDash(d.material, d.dashPx, d.gapPx, this.#worldPerPx(d.at));
  }

  update(state: EditSceneState): void {
    this.#clear();
    this.#worldPerPx = state.worldPerPx;
    // 平面の状態(正距円筒の表示)はボリュームの辺・面と回転の案内を描かない(詳細設計 §4.39)。
    const plane = state.plane === true;
    for (const v of plane ? [] : state.volumes) {
      const selected = v.id === state.selectedId;
      if (state.outlinesOnly && !selected) continue;
      const color = v.id === state.invalidId ? EDIT_COLORS.invalid : selected ? EDIT_COLORS.accent : EDIT_COLORS.other;
      this.#volume(v, color, selected, selected || v.id === state.hoverId, selected && !state.outlinesOnly);
    }
    if (state.mode === 'pano' && state.pano !== null) {
      const pano = state.pano;
      const lift = state.liftOutline ?? ((edges: readonly (readonly Point2[])[]) => edges.map((edge) => edge.map((p) => maskPoint(pano, p[0], p[1]))));
      for (const m of state.masks2d) {
        const selected = m.id === state.selectedId;
        if (state.outlinesOnly && !selected) continue;
        this.#maskOutline(lift(outlineMask2d(m)), m.id === state.invalidId ? EDIT_COLORS.invalid : selected ? EDIT_COLORS.accent : EDIT_COLORS.mask);
      }
    }
    if (state.frame !== undefined && state.frame !== null && state.frame.length > 0) {
      this.#thickLines(state.frame, FRAME_LOOK.outlineColor, FRAME_LOOK.outlineWidth, null, ORDER.frameOutline);
      this.#thickLines(state.frame, FRAME_LOOK.color, FRAME_LOOK.width, null, ORDER.frame);
    }
    if (state.draft !== null) this.#draft(state.draft, state.worldPerPx);
    if (state.guide !== null && !plane) this.#guide(state.guide, state.worldPerPx);
    if (state.handles.length > 0) this.#handles(state.handles, state.screenAngle);
  }

  #add(...items: { dispose(): void }[]): void {
    this.#disposables.push(...items);
  }

  #clear(): void {
    for (const c of [...this.group.children]) c.removeFromParent();
    for (const d of this.#disposables.splice(0)) d.dispose();
    this.#lineMaterials.length = 0;
    this.#pxDashes.length = 0;
  }

  /**
   * ボリューム: 辺は見える所を実線、点群の裏の所を同じ色・同じ太さの点線の 2 つの LineSegments2 で、面(選択中だけ)は点群の裏の所を捨てる
   * ShaderMaterial で描く(VOLUME_LOOK・詳細設計 §4.43)。
   */
  #volume(v: Volume, color: number, selected: boolean, bold: boolean, fill: boolean): void {
    // 辺と面は局所座標で組んでサイト座標にしたもの(volumeEdgeSegments・volumeFaceTriangles。§4.58)。
    const edges = volumeEdgeSegments(v);
    const segs: number[] = edges.flatMap(([a, b]) => [...a, ...b]);
    const width = selected ? VOLUME_LOOK.selectedWidth : VOLUME_LOOK.otherWidth;
    const opacity = bold ? VOLUME_LOOK.boldOpacity : VOLUME_LOOK.otherOpacity;
    const at: Vec3 = edges[0]![0];
    this.#volumeEdges(segs, color, width, opacity, 'hidden', at, ORDER.hiddenEdges);
    this.#volumeEdges(segs, color, width, opacity, 'visible', at, ORDER.edges);
    if (!fill) return;
    // 面を半透明で塗る(下端・上端の面と側面)。
    const pos: number[] = volumeFaceTriangles(v).flatMap((p) => [...p]);
    const faces = new BufferGeometry();
    faces.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const material = new ShaderMaterial({
      uniforms: { ...this.#hide, ...this.#panoHide, uColor: { value: new Color(color) }, uOpacity: { value: VOLUME_LOOK.faceOpacity } },
      vertexShader: FACE_VERTEX_SHADER,
      fragmentShader: FACE_FRAGMENT_SHADER,
      transparent: true,
      side: DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new Mesh(faces, material);
    mesh.renderOrder = ORDER.faces;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.#add(faces, material);
  }

  /** ボリュームの辺の片方(visible は見える所の実線、hidden は点群の裏の所の点線)。 */
  #volumeEdges(segs: readonly number[], color: number, width: number, opacity: number, part: HidePart, at: Vec3, order: number): void {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions([...segs]);
    const dashed = part === 'hidden';
    const material = new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthTest: false, depthWrite: false, dashed });
    material.fragmentShader = withCloudHide(material.fragmentShader, part);
    material.vertexShader = withLineHidePos(material.vertexShader);
    Object.assign(material.uniforms, this.#hide, this.#panoHide);
    material.resolution.copy(this.#resolution);
    if (dashed) {
      const dash: PxDash = { material, at, dashPx: VOLUME_LOOK.dashPx, gapPx: VOLUME_LOOK.gapPx };
      setDash(material, dash.dashPx, dash.gapPx, this.#worldPerPx(at));
      this.#pxDashes.push(dash);
    }
    const lines = new LineSegments2(geometry, material);
    if (dashed) lines.computeLineDistances();
    lines.renderOrder = order;
    lines.frustumCulled = false;
    this.group.add(lines);
    this.#lineMaterials.push(material);
    this.#add(geometry, material);
  }

  #maskOutline(polylines: readonly (readonly Vec3[])[], color: number): void {
    const segs: number[] = [];
    for (const line of polylines) {
      for (let i = 0; i + 1 < line.length; i++) segs.push(...(line[i] as Vec3), ...(line[i + 1] as Vec3));
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(segs, 3));
    const material = new LineBasicMaterial({ color, depthTest: false, transparent: true });
    const lines = new LineSegments(geometry, material);
    lines.renderOrder = ORDER.maskOutline;
    this.group.add(lines);
    this.#add(geometry, material);
  }

  /** 置いている途中の図形: 置いた辺は太い実線、仮の辺・戻る辺・矩形の下書きは破線、頂点は頂点のハンドルと同じ点。 */
  #draft(draft: DraftScene, worldPerPx: (p: Vec3) => number): void {
    const ref = draft.points[0] ?? draft.dashed[0]?.[0] ?? null;
    const perPx = ref === null ? 0 : worldPerPx(ref);
    if (draft.solid.length > 0) this.#thickLines(draft.solid, EDIT_COLORS.accent, DRAFT_LOOK.solidWidth, null, ORDER.draftLines);
    if (draft.dashed.length > 0) {
      const dash = { dash: DRAFT_LOOK.dashPx * perPx, gap: DRAFT_LOOK.gapPx * perPx };
      this.#thickLines(draft.dashed, draft.invalid ? EDIT_COLORS.invalid : EDIT_COLORS.accent, DRAFT_LOOK.dashedWidth, dash, ORDER.draftLines);
    }
    const plain = draft.closable === null ? draft.points : draft.points.slice(1);
    if (plain.length > 0) this.#points(plain, DRAFT_LOOK.point, ORDER.draftPoints);
    if (draft.closable !== null) this.#points([draft.closable], DRAFT_LOOK.closable, ORDER.draftPoints);
  }

  /** 回転の案内の円(紫の破線)。 */
  #guide(guide: NonNullable<EditSceneState['guide']>, worldPerPx: (p: Vec3) => number): void {
    const n = 96;
    const ring: Vec3[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      ring.push([guide.center[0] + guide.radius * Math.cos(a), guide.center[1] + guide.radius * Math.sin(a), guide.center[2]]);
    }
    const perPx = worldPerPx(ring[0] as Vec3);
    this.#thickLines([ring], GUIDE_LOOK.color, GUIDE_LOOK.width, { dash: GUIDE_LOOK.dashPx * perPx, gap: GUIDE_LOOK.gapPx * perPx }, ORDER.guide);
  }

  /** 画面の px で太さが一定の線(折れ線の並び)。dash が null なら実線。 */
  #thickLines(lines: readonly (readonly Vec3[])[], color: number, width: number, dash: { dash: number; gap: number } | null, order: number): void {
    const segs: number[] = [];
    for (const line of lines) for (let i = 0; i + 1 < line.length; i++) segs.push(...(line[i] as Vec3), ...(line[i + 1] as Vec3));
    if (segs.length === 0) return;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(segs);
    const material = new LineMaterial({
      color,
      linewidth: width,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      dashed: dash !== null && dash.dash > 0,
      dashSize: dash?.dash ?? 1,
      gapSize: dash?.gap ?? 1,
    });
    material.resolution.copy(this.#resolution);
    const lines2 = new LineSegments2(geometry, material);
    if (material.dashed) lines2.computeLineDistances();
    lines2.renderOrder = order;
    lines2.frustumCulled = false;
    this.group.add(lines2);
    this.#lineMaterials.push(material);
    this.#add(geometry, material);
  }

  /** 同じ見た目の点を 1 つの Points で、画面で一定の大きさで描く。angle は形の向きの画面の角(縦の形をその向きへ回す。無ければ回さない)。 */
  #points(points: readonly Vec3[], look: PointLook, order: number, angle: number | null = null): void {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points.flatMap((p) => [...p]), 3));
    const material = new PointsMaterial({
      map: angle === null ? this.#icon(look) : this.#rotatedIcon(look, angle),
      size: iconSidePx(look),
      sizeAttenuation: false,
      transparent: true,
      opacity: look.opacity,
      alphaTest: 0.02,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new Points(geometry, material);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.#add(geometry, material);
  }

  #icon(look: PointLook): CanvasTexture {
    const key = `${look.shape}|${look.color}|${look.size}`;
    let texture = this.#icons.get(key);
    if (texture === undefined) {
      texture = iconTexture(look);
      this.#icons.set(key, texture);
    }
    return texture;
  }

  /** 縦の形(高さの矢印)を画面の角 angle の向きへ回した texture(1° ごとに作って持つ)。縦の形の向き(画面の角 π/2)を angle へ回す。 */
  #rotatedIcon(look: PointLook, angle: number): CanvasTexture {
    const deg = Math.round((angle * 180) / Math.PI);
    const key = `${look.shape}|${look.color}|${look.size}|${deg}`;
    let texture = this.#icons.get(key);
    if (texture === undefined) {
      texture = iconTexture(look, (deg * Math.PI) / 180 - Math.PI / 2);
      this.#icons.set(key, texture);
    }
    return texture;
  }

  /**
   * ハンドルは種類ごとの形と色(edit-look.ts)で、深度を見ずに最後に描く。本体は描かない。向き axis を持つハンドル(垂直のボリュームの厚み)は、
   * screenAngle の角で回した形で 1 つずつ描く(角が無ければ回さない。§4.58)。
   */
  #handles(handles: readonly PlacedHandle[], screenAngle: EditSceneState['screenAngle']): void {
    const byLook = new Map<PointLook, Vec3[]>();
    for (const h of handles) {
      const look = HANDLE_LOOKS[h.handle.kind];
      if (look === null) continue;
      const angle = h.axis === undefined || screenAngle === undefined ? null : screenAngle(h.position, h.axis);
      if (angle !== null) {
        this.#points([h.position], look, ORDER.handles, angle);
        continue;
      }
      const list = byLook.get(look) ?? [];
      list.push(h.position);
      byLook.set(look, list);
    }
    for (const [look, points] of byLook) this.#points(points, look, ORDER.handles);
  }

  dispose(): void {
    this.#clear();
    this.setPanoDepth(null);
    for (const t of this.#icons.values()) t.dispose();
    this.#icons.clear();
    this.group.removeFromParent();
  }
}
