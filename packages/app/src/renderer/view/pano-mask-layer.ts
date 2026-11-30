// 写真の上のパノラマのマスクの層(詳細設計 §73.23.5・§73.23.6)。輪郭・置いている線・ハンドル・塗りを three で描く。
// 置き方は当たる範囲の重ね表示(pano-overlay.ts)と同じ: 群をパノラマの向き(局所 → サイト)で回し、描くたびに視点の位置へ写真の球の半径の 0.9 倍で置く。
// 線と塗りは群の子(局所の単位球の上。局所の方向 d = (cos lat cos lon, cos lat sin lon, sin lat))で、奥行きと比べず書かない(写真そのものに付く)。
// ハンドルはスペースクリアのハンドルの層(HideHandleLayer)をそのまま使い、群の名前だけを替える(色・大きさ・選んだ見た目が同じ)。
import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, Color, DataTexture, DoubleSide, Group, LinearFilter, Mesh, NoColorSpace, RGBAFormat, type OrthographicCamera, type PerspectiveCamera, type Scene, ShaderMaterial, UnsignedByteType, Vector3 } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';
import { mask2dContains, normalizeMask2dShape, type Mask2dShape, type Point2 } from '../../shared/be-core.ts';
import { outlineOf, splitEdge } from '../../shared/mask-pano-shape.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { HIDE_OUTLINE_HOVER_COLOR, HIDE_OUTLINE_PX, HIDE_PREVIEW_PX } from './hide-volume.ts';
import { HideHandleLayer, type HideHandle } from './hide-volume-handles.ts';
import type { PanoMaskLayerMask, PanoMaskLayerState } from './pano-mask-input.ts';
import { PANO_OVERLAY_RENDER_ORDER, equirectSurface } from './pano-overlay.ts';
import { MASK_OVERLAY_ALPHA, MASK_OVERLAY_EDITING_RGB, MASK_OVERLAY_OTHER_RGB } from './pano-overlay-pixels.ts';

export type { PanoMaskLayerState } from './pano-mask-input.ts';

/** 輪郭の色(3D の区画の輪郭の橙。viewport.ts の MASK_OUTLINE_COLOR と同じ値。§73.23.5)。 */
export const PANO_MASK_OUTLINE_COLOR = 0xff8c1a;
/** 受け付けない位置のカーソルまでの線の色(赤。設計 §5.11)。 */
export const PANO_MASK_INVALID_COLOR = 0xff0000;
/** 置いている途中の破線の刻み(局所の単位球の長さ。おおよそ 1.1°・0.9°)。 */
export const PANO_MASK_DASH = { dash: 0.02, gap: 0.015 } as const;
/** 塗りの画像の大きさ(正距円筒。§73.23.6)。 */
export const PANO_MASK_FILL_SIZE: readonly [number, number] = [1024, 512];
/** 群の名前・ハンドルの群の名前(スペースクリアのハンドルの群 sv-hide-volume-handles と取り違えない)。 */
export const PANO_MASK_LAYER_NAME = 'sv-mask-pano-layer';
export const PANO_MASK_HANDLES_NAME = 'sv-mask-pano-handles';
/** 線の描く順(塗り PANO_OVERLAY_RENDER_ORDER の後)。 */
const LINE_RENDER_ORDER = PANO_OVERLAY_RENDER_ORDER + 1;
/** 写真の球の半径に対する大きさ(pano-overlay.ts と同じ)。 */
const INSIDE = 0.9;
const DEG = Math.PI / 180;

const VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 色は塗りの値のまま出す(pano-overlay.ts と同じく色空間の変換をしない)。
const FRAGMENT = `
uniform sampler2D uMap;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(uMap, vUv);
  if (c.a <= 0.0) discard;
  gl_FragColor = c;
}
`;

export interface PanoMaskLayerDeps {
  /** 描くカメラ(ハンドルを画面の px の大きさにする)。 */
  camera(): PerspectiveCamera | OrthographicCamera;
  /** 描く面の大きさ(CSS の px。線の太さ)。 */
  size(): { readonly width: number; readonly height: number };
}

/** 局所の方向(core の 2D マスクの緯度・経度の決まり)。 */
const dirOf = (p: Point2): [number, number, number] => [Math.cos(p[0] * DEG) * Math.cos(p[1] * DEG), Math.cos(p[0] * DEG) * Math.sin(p[1] * DEG), Math.sin(p[0] * DEG)];

/** 線 1 本の見た目と中身(局所の点の列を線分に分けたもの)。 */
interface LineSpec {
  readonly id: string;
  readonly color: number;
  readonly widthPx: number;
  readonly dashed: boolean;
  /** 線分の端の組(緯度・経度)。 */
  readonly segments: readonly (readonly [Point2, Point2])[];
}

/** 閉じた・開いた点の列を線分に。 */
const segmentsOf = (pts: readonly Point2[]): [Point2, Point2][] => pts.slice(1).map((q, i): [Point2, Point2] => [pts[i]!, q]);

/** 辺 p → q を 1° ごとに折った線分(経度は短い方の弧。§73.19)。 */
const foldedEdge = (p: Point2, q: Point2): [Point2, Point2][] => segmentsOf(splitEdge(p, q));

/** マスクの輪郭の見た目(3D の区画の輪郭と同じ: 編集中は橙の太線、ホバーはマゼンタ、ほかは橙。§73.23.5)。 */
function maskStyle(m: PanoMaskLayerMask): { color: number; widthPx: number } {
  if (m.editing) return { color: PANO_MASK_OUTLINE_COLOR, widthPx: HIDE_PREVIEW_PX.bottom };
  return { color: m.hover ? HIDE_OUTLINE_HOVER_COLOR : PANO_MASK_OUTLINE_COLOR, widthPx: HIDE_OUTLINE_PX };
}

/** 描く線(§73.23.5): 輪郭の目が入・ホバー・編集中のマスクの輪郭(ホバーは最後)と、置いている途中の線。 */
export function panoMaskLines(state: PanoMaskLayerState): LineSpec[] {
  const out: LineSpec[] = [];
  let hovered: LineSpec | null = null;
  for (const m of state.masks) {
    if (!m.outlined && !m.hover && !m.editing) continue;
    const spec: LineSpec = { id: m.id, ...maskStyle(m), dashed: false, segments: segmentsOf(outlineOf(m.shape)) };
    if (m.hover && !m.editing) hovered = spec;
    else out.push(spec);
  }
  if (hovered !== null) out.push(hovered);
  const d = state.draft;
  if (d !== null) {
    const pts = d.points;
    if (d.kind === 'polygon' && pts.length >= 2) {
      out.push({ id: 'draft', color: PANO_MASK_OUTLINE_COLOR, widthPx: HIDE_PREVIEW_PX.bottom, dashed: false, segments: pts.slice(1).flatMap((q, i) => foldedEdge(pts[i]!, q)) });
    }
    const c = d.cursor;
    if (c !== null && pts.length > 0) {
      let segments: [Point2, Point2][];
      if (d.kind === 'rect') {
        const a = pts[0]!;
        const corners: Point2[] = [a, [a[0], c[1]], c, [c[0], a[1]]];
        segments = corners.flatMap((p, i) => foldedEdge(p, corners[(i + 1) % 4]!));
      } else {
        segments = foldedEdge(pts[pts.length - 1]!, c);
        if (pts.length >= 2) segments.push(...foldedEdge(c, pts[0]!));
      }
      out.push({ id: 'draft-cursor', color: d.invalid ? PANO_MASK_INVALID_COLOR : PANO_MASK_OUTLINE_COLOR, widthPx: HIDE_OUTLINE_PX, dashed: true, segments });
    }
  }
  return out;
}

/** 塗りに使う形(core の正規化。読めない形は null)。 */
function planned(shape: Mask2dShape) {
  try {
    return normalizeMask2dShape({ id: '', shape });
  } catch {
    return null;
  }
}

/**
 * 塗りの画素(§73.23.6)。正距円筒 width × height の RGBA に、画素の中心(core の equirectPixelLatLon と同じ: 緯度 90 − (y + 0.5) / H × 180、
 * 経度 180 − (x + 0.5) / W × 360)が core の mask2dContains で中のマスクを塗る。編集中は橙、ほかは青、濃さ 0.35。重なった所は先に塗った方
 * (編集中を先に塗る)。外接の範囲の外の画素は確かめない。
 */
export function panoMaskFillPixels(masks: readonly PanoMaskLayerMask[], width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const alpha = Math.round(MASK_OVERLAY_ALPHA.visible * 255);
  const lats = Float64Array.from({ length: height }, (_, y) => 90 - ((y + 0.5) / height) * 180);
  const lons = Float64Array.from({ length: width }, (_, x) => 180 - ((x + 0.5) / width) * 360);
  const ordered = [...masks.filter((m) => m.editing), ...masks.filter((m) => !m.editing)];
  const eps = 1e-9;
  for (const m of ordered) {
    const p = planned(m.shape);
    if (p === null) continue;
    let latLo: number;
    let latHi: number;
    let lonLo: number;
    let lonHi: number;
    if (p.type === 'rect') {
      latLo = p.latMin;
      latHi = p.latMax;
      lonLo = p.lonMin;
      lonHi = p.lonMin <= p.lonMax ? p.lonMax : p.lonMax + 360;
    } else {
      latLo = Math.min(...p.points.map((q) => q[0]));
      latHi = Math.max(...p.points.map((q) => q[0]));
      lonLo = Math.min(...p.points.map((q) => q[1]));
      lonHi = Math.max(...p.points.map((q) => q[1]));
    }
    const inLon = (lon: number): boolean => [lon - 360, lon, lon + 360].some((l) => l >= lonLo - eps && l <= lonHi + eps);
    const [r, g, b] = m.editing ? MASK_OVERLAY_EDITING_RGB : MASK_OVERLAY_OTHER_RGB;
    for (let x = 0; x < width; x++) {
      const lon = lons[x]!;
      if (!inLon(lon)) continue;
      for (let y = 0; y < height; y++) {
        const lat = lats[y]!;
        if (lat < latLo - eps || lat > latHi + eps) continue;
        const k = (y * width + x) * 4;
        if (out[k + 3] !== 0 || !mask2dContains(p, lat, lon)) continue;
        out[k] = r;
        out[k + 1] = g;
        out[k + 2] = b;
        out[k + 3] = alpha;
      }
    }
  }
  return out;
}

/** 試験の口(線は世界の座標の線分の始まり)。 */
export interface PanoMaskLayerProbe {
  readonly lines: readonly { readonly id: string; readonly color: number; readonly widthPx: number; readonly dashed: boolean; readonly depthTest: boolean; readonly points: readonly Vec3[] }[];
  readonly handles: readonly HideHandle[];
  readonly fill: { readonly visible: boolean; readonly renderOrder: number; readonly depthTest: boolean; readonly depthWrite: boolean; readonly builds: number };
  /** 線を作り直した回数。 */
  readonly builds: number;
}

export class PanoMaskLayer {
  /** 線と塗りの群(パノラマの向きで回し、視点の位置へ置く)。 */
  readonly group = new Group();
  /** ハンドル(スペースクリアのハンドルの層。シーンの直下でサイトの座標に置く)。 */
  readonly handleLayer: HideHandleLayer;
  readonly #deps: PanoMaskLayerDeps;
  #lines: { readonly spec: LineSpec; readonly mesh: LineSegments2 }[] = [];
  #linesKey: string | null = null;
  #lineBuilds = 0;
  readonly #fillGeometry: BufferGeometry;
  #fill: { readonly mesh: Mesh<BufferGeometry, ShaderMaterial>; readonly texture: DataTexture } | null = null;
  #fillKey: string | null = null;
  #fillBuilds = 0;
  #handles: HideHandle[] = [];
  #quaternion: QuatTuple | null = null;

  constructor(scene: Pick<Scene, 'add' | 'remove'>, deps: PanoMaskLayerDeps) {
    this.#deps = deps;
    this.group.name = PANO_MASK_LAYER_NAME;
    this.group.visible = false;
    scene.add(this.group);
    this.handleLayer = new HideHandleLayer(scene as Scene);
    this.handleLayer.group.name = PANO_MASK_HANDLES_NAME;
    const s = equirectSurface();
    this.#fillGeometry = new BufferGeometry();
    this.#fillGeometry.setAttribute('position', new BufferAttribute(s.positions, 3));
    this.#fillGeometry.setAttribute('uv', new BufferAttribute(s.uvs, 2));
    this.#fillGeometry.setIndex(new BufferAttribute(s.index, 1));
  }

  /** パノラマの向き(局所 → サイト [w, x, y, z])。 */
  setPano(quaternion: QuatTuple): void {
    this.#quaternion = quaternion;
    const [w, x, y, z] = quaternion;
    this.group.quaternion.set(x, y, z, w).normalize();
    this.group.updateMatrixWorld();
  }

  /** 中心と半径(描くたびに視点の位置へ、写真の球と同じ半径で渡す。内側に置くため 0.9 倍にする)。 */
  place(position: Vec3Tuple, radius: number): void {
    this.group.position.set(position[0], position[1], position[2]);
    this.group.scale.setScalar(radius * INSIDE);
    this.group.updateMatrixWorld();
  }

  /** 描き直す(§73.23.5)。形・線・塗りの中身が前と同じなら作り直さない(ドラッグの間も描くたびに高々 1 回)。ハンドルは毎回置き直す。 */
  update(state: PanoMaskLayerState): void {
    if (state.pano === null) {
      this.#setLines([], '');
      this.#setFill(null);
      this.#handles = [];
      this.handleLayer.update(null);
      this.group.visible = false;
      return;
    }
    const q = state.pano.quaternion;
    if (this.#quaternion === null || q.some((v, i) => v !== this.#quaternion![i])) this.setPano(q);
    const lines = panoMaskLines(state);
    this.#setLines(lines, JSON.stringify(lines));
    this.#setFill(state.fill ? state.masks : null);
    this.#placeHandles(state);
    this.group.visible = true;
  }

  #setLines(lines: readonly LineSpec[], key: string): void {
    const { width, height } = this.#deps.size();
    for (const l of this.#lines) l.mesh.material.resolution.set(width, height);
    if (key === this.#linesKey) return;
    this.#linesKey = key;
    this.#clearLines();
    if (lines.length === 0) return;
    this.#lineBuilds++;
    for (const spec of lines) {
      const positions = new Float32Array(spec.segments.length * 6);
      spec.segments.forEach(([a, b], i) => {
        positions.set(dirOf(a), i * 6);
        positions.set(dirOf(b), i * 6 + 3);
      });
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      const material = new LineMaterial({
        color: new Color(spec.color).getHex(),
        linewidth: spec.widthPx,
        transparent: true,
        opacity: 1,
        depthTest: false,
        depthWrite: false,
        dashed: spec.dashed,
        dashSize: PANO_MASK_DASH.dash,
        gapSize: PANO_MASK_DASH.gap,
      });
      material.resolution.set(width, height);
      const mesh = new LineSegments2(geometry, material);
      if (spec.dashed) mesh.computeLineDistances();
      mesh.renderOrder = LINE_RENDER_ORDER;
      mesh.frustumCulled = false;
      mesh.name = `${PANO_MASK_LAYER_NAME}-line`;
      this.group.add(mesh);
      this.#lines.push({ spec, mesh });
    }
  }

  #clearLines(): void {
    for (const l of this.#lines) {
      l.mesh.removeFromParent();
      l.mesh.geometry.dispose();
      l.mesh.material.dispose();
    }
    this.#lines = [];
  }

  /** 塗りの面(§73.23.6)。masks が null なら出さない。形と編集中が前と同じなら作り直さない。 */
  #setFill(masks: readonly PanoMaskLayerMask[] | null): void {
    const key = masks === null ? null : JSON.stringify(masks.map((m) => [m.id, m.shape, m.editing]));
    if (key === this.#fillKey) return;
    this.#fillKey = key;
    this.#clearFill();
    if (masks === null || masks.length === 0) return;
    const [W, H] = PANO_MASK_FILL_SIZE;
    const data = panoMaskFillPixels(masks, W, H);
    this.#fillBuilds++;
    const texture = new DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), W, H, RGBAFormat, UnsignedByteType);
    texture.flipY = false;
    texture.colorSpace = NoColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.wrapS = ClampToEdgeWrapping;
    texture.wrapT = ClampToEdgeWrapping;
    texture.needsUpdate = true;
    const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { uMap: { value: texture } }, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide });
    const mesh = new Mesh(this.#fillGeometry, material);
    mesh.renderOrder = PANO_OVERLAY_RENDER_ORDER;
    mesh.frustumCulled = false;
    mesh.name = `${PANO_MASK_LAYER_NAME}-fill`;
    this.group.add(mesh);
    this.#fill = { mesh, texture };
  }

  #clearFill(): void {
    const f = this.#fill;
    if (f === null) return;
    f.mesh.removeFromParent();
    f.mesh.material.dispose();
    f.texture.dispose();
    this.#fill = null;
  }

  /** ハンドルを写真の球の内側の向きのサイトの座標へ置き、スペースクリアのハンドルの層で描く(辺の中点は mid、頂点・隅はそのまま)。 */
  #placeHandles(state: PanoMaskLayerState): void {
    this.group.updateMatrixWorld();
    this.#handles = state.handles.map((h, index): HideHandle => {
      const w = this.group.localToWorld(new Vector3(...dirOf(h.at)));
      const kind = h.kind === 'corner' ? 'corner' : h.kind === 'vertex' ? 'vertex' : 'mid';
      return { kind, face: 'bottom', index, x: 0, y: 0, p: [w.x, w.y, w.z], depth: 0, selected: h.selected };
    });
    if (this.#handles.length === 0) {
      this.handleLayer.update(null);
      return;
    }
    this.handleLayer.update({ camera: this.#deps.camera(), heightPx: this.#deps.size().height, handles: this.#handles, markers: [], grip: null, plate: null, axes: null });
  }

  probe(): PanoMaskLayerProbe {
    this.group.updateMatrixWorld();
    const lines = this.#lines.map(({ spec, mesh }) => ({
      id: spec.id,
      color: spec.color,
      widthPx: spec.widthPx,
      dashed: spec.dashed,
      depthTest: mesh.material.depthTest,
      points: spec.segments.map(([a]): Vec3 => {
        const w = this.group.localToWorld(new Vector3(...dirOf(a)));
        return [w.x, w.y, w.z];
      }),
    }));
    const f = this.#fill;
    return {
      lines,
      handles: this.#handles,
      fill: { visible: f !== null && this.group.visible, renderOrder: f?.mesh.renderOrder ?? 0, depthTest: f?.mesh.material.depthTest ?? false, depthWrite: f?.mesh.material.depthWrite ?? false, builds: this.#fillBuilds },
      builds: this.#lineBuilds,
    };
  }

  dispose(): void {
    this.#clearLines();
    this.#clearFill();
    this.#fillGeometry.dispose();
    this.handleLayer.dispose();
    this.group.removeFromParent();
  }
}
