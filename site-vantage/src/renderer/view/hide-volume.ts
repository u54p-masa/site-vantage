// スペースクリアの描かない判定の純関数(詳細設計 §62.4)。形の表の原点と詰め方、テクスチャ、ノードの行列、内外の判定、矩形の既定、名前の既定、平面図の重ねの配列。
// 3D 表示の枠線の描く項目・線分・見た目・切り取りの平面と定数(詳細設計 §62.14)。three に触らない。
// 判定の順と式は頂点シェーダ(cloud-material.ts の svHidden)と同じにする(移植元は mmview2 pointcloud-hide-volume 詳細設計 §3.3・§4.2)。
import { depthClipPlanes, type DepthSlab } from './crop-mode.ts';
import { DataTexture, FloatType, NearestFilter, RGBAFormat } from 'three';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { HIDE_VOLUME_LIMITS, type HideVolume } from '../../shared/hide-volume.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { Vec2 } from '../volume/polygon.ts';
import { cropAxes, type CropBox } from './crop-box.ts';
import type { PlanView } from './plan-camera.ts';
import { edgeMidpoints, type EditorState } from './polygon-editor.ts';
import type { MarkerState } from './volume-layer.ts';
import type { PolygonArrays } from './volume-overlay.ts';

export const HIDE_MAX_VOLUMES = HIDE_VOLUME_LIMITS.maxVolumes;
export const HIDE_MAX_VERTICES = HIDE_VOLUME_LIMITS.maxVertices;
/** 形の表の寸法(列 0〜上限−1 が頂点、上限が外接矩形、上限+1 が高さと頂点の数)。 */
export const HIDE_TABLE_WIDTH = HIDE_MAX_VERTICES + 2;
export const HIDE_TABLE_HEIGHT = HIDE_MAX_VOLUMES;

/** 描かない判定に使う形(サイト座標)。 */
export interface HideShape {
  readonly vertices: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
}

/** 形の表の原点: 頂点の x・y の最小と底面の最小を 1 m に切り下げた値。空なら原点。 */
export function hideOrigin(shapes: readonly HideShape[]): Vec3 {
  if (shapes.length === 0) return [0, 0, 0];
  let x = Infinity;
  let y = Infinity;
  let z = Infinity;
  for (const s of shapes.slice(0, HIDE_MAX_VOLUMES)) {
    for (const [vx, vy] of s.vertices) {
      x = Math.min(x, vx);
      y = Math.min(y, vy);
    }
    z = Math.min(z, s.bottom);
  }
  return [Math.floor(x), Math.floor(y), Math.floor(z)];
}

/** 形の表を詰める(RGBA × 幅 × 高さ。使わない画素は 0)。上限を超える立体と頂点は切る。 */
export function packHideTable(shapes: readonly HideShape[], origin: Vec3, out: Float32Array = new Float32Array(HIDE_TABLE_WIDTH * HIDE_TABLE_HEIGHT * 4)): Float32Array {
  out.fill(0);
  shapes.slice(0, HIDE_MAX_VOLUMES).forEach((s, row) => {
    const verts = s.vertices.slice(0, HIDE_MAX_VERTICES);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    verts.forEach(([vx, vy], col) => {
      const x = vx - origin[0];
      const y = vy - origin[1];
      const i = (row * HIDE_TABLE_WIDTH + col) * 4;
      out[i] = x;
      out[i + 1] = y;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    });
    const b = (row * HIDE_TABLE_WIDTH + HIDE_MAX_VERTICES) * 4;
    out.set([minX, minY, maxX, maxY], b);
    out.set([s.bottom - origin[2], s.top - origin[2], verts.length, 0], b + 4);
  });
  return out;
}

/** 寸法を固定した形の表のテクスチャ(作り直さない)。 */
export function createHideTexture(): DataTexture {
  const t = new DataTexture(new Float32Array(HIDE_TABLE_WIDTH * HIDE_TABLE_HEIGHT * 4), HIDE_TABLE_WIDTH, HIDE_TABLE_HEIGHT, RGBAFormat, FloatType);
  t.minFilter = NearestFilter;
  t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** ノードの座標 l → (M · (l + nodeMin)) − origin の行優先 12 項目(倍精度で合成する)。 */
export function hideNodeMatrix(origin: Vec3, m: AffineMatrix12, nodeMin: Vec3): number[] {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    const a = m[r * 4]!;
    const b = m[r * 4 + 1]!;
    const c = m[r * 4 + 2]!;
    out.push(a, b, c, a * nodeMin[0] + b * nodeMin[1] + c * nodeMin[2] + m[r * 4 + 3]! - origin[r]!);
  }
  return out;
}

/** 頂点シェーダと同じ順(高さ → 外接矩形 → 偶奇)と同じ交差の式で、origin からの相対で中か。 */
export function shapeContains(shape: HideShape, p: Vec3, origin: Vec3 = [0, 0, 0]): boolean {
  const qx = p[0] - origin[0];
  const qy = p[1] - origin[1];
  const qz = p[2] - origin[2];
  if (qz < shape.bottom - origin[2] || qz > shape.top - origin[2]) return false;
  const verts = shape.vertices.slice(0, HIDE_MAX_VERTICES).map(([x, y]) => [x - origin[0], y - origin[1]] as const);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of verts) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (qx < minX || qy < minY || qx > maxX || qy > maxY) return false;
  let inside = false;
  let a = verts[verts.length - 1]!;
  for (const c of verts) {
    if (c[1] > qy !== a[1] > qy && qx < ((a[0] - c[0]) * (qy - c[1])) / (a[1] - c[1]) + c[0]) inside = !inside;
    a = c;
  }
  return inside;
}

/** 先頭の上限の立体のどれかの中か(サイト座標)。 */
export function hiddenByShapes(shapes: readonly HideShape[], p: Vec3): boolean {
  if (shapes.length === 0) return false;
  const origin = hideOrigin(shapes);
  return shapes.slice(0, HIDE_MAX_VOLUMES).some((s) => shapeContains(s, p, origin));
}

/** 矩形の既定: 平面図の中心を中心に、辺 = 表示の高さ ÷ 4(0.1 m に丸め、1 m 以上)の反時計回りの 4 頂点。 */
export function defaultRect(view: PlanView): Vec2[] {
  const side = Math.max(1, Math.round((view.height / 4) * 10) / 10);
  const h = side / 2;
  return [
    [view.cx - h, view.cy - h],
    [view.cx + h, view.cy - h],
    [view.cx + h, view.cy + h],
    [view.cx - h, view.cy + h],
  ];
}

/** 前後の空白を除いた名前のどれとも一致しない format(N) の最小の正の整数 N の名前。 */
export function nextHideName(names: readonly string[], format: (n: number) => string): string {
  const used = new Set(names.map((n) => n.trim()));
  for (let n = 1; ; n++) {
    const name = format(n);
    if (!used.has(name.trim())) return name;
  }
}

/** 視点を寄せる球(詳細設計 §62.4): 中心は頂点の外接矩形の中心と高さの中、半径は外接箱の対角の半分(0.1 m 以上)。 */
export function hideVolumeSphere(v: HideShape): { readonly center: Vec3; readonly radius: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of v.vertices) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const radius = Math.hypot(maxX - minX, maxY - minY, v.top - v.bottom) / 2;
  return { center: [(minX + maxX) / 2, (minY + maxY) / 2, (v.bottom + v.top) / 2], radius: Math.max(radius, 0.1) };
}

/** 平面図の重ねの配列(VolumeLayer.setPolygon の引数)。頂点の高さはどれも planZ、閉じていれば辺の中点。 */
export function hideDraftOverlay(editor: EditorState, origin: Vec3, planZ: number): { readonly arrays: PolygonArrays; readonly states: MarkerState[]; readonly mids: Float32Array | null } {
  const positions = new Float32Array(editor.vertices.length * 3);
  editor.vertices.forEach(([x, y], i) => positions.set([x - origin[0], y - origin[1], planZ], i * 3));
  const states: MarkerState[] = editor.vertices.map((_, i) => (editor.selected === i ? 'selected' : 'normal'));
  let mids: Float32Array | null = null;
  if (editor.closed) {
    const m = edgeMidpoints(editor);
    mids = new Float32Array(m.length * 3);
    m.forEach(([x, y], i) => mids!.set([x - origin[0], y - origin[1], planZ], i * 3));
  }
  return { arrays: { positions, undetermined: new Uint8Array(editor.vertices.length) }, states, mids };
}

// ---- 3D 表示の枠線(詳細設計 §62.14)----

/** 枠線の色((229, 83, 75)。2D フロアマップの MAP_HIDE_COLOR と同じ色)。 */
export const HIDE_OUTLINE_COLOR = 0xe5534b;
/** 選んでいる立体の縁の色。 */
export const HIDE_OUTLINE_HALO_COLOR = 0xffffff;
/** 線の太さ(画面の CSS px)。 */
export const HIDE_OUTLINE_PX = { on: 2, off: 1.5, selected: 3, halo: 5 } as const;
/** 切っている立体の点線の刻み(現場の m)。 */
export const HIDE_OUTLINE_DASH_M = { dash: 0.15, gap: 0.1 } as const;
/** 点群・3D モデル・パノラマより奥の部分の不透明度。 */
export const HIDE_OUTLINE_OCCLUDED_OPACITY = 0.35;

/** 下書き(HideVolumeService.draft の editor の頂点・閉じたかと高さ)。 */
export interface HideOutlineDraft {
  readonly id: string | null;
  readonly vertices: readonly Vec2[];
  readonly closed: boolean;
  readonly bottom: number;
  readonly top: number;
}

/** 枠線の層へ渡す状態。 */
export interface HideVolumeLayerState {
  readonly volumes: readonly HideVolume[];
  readonly selectedId: string | null;
  readonly draft: HideOutlineDraft | null;
}

/** 描く項目 1 つ(id は新しい下書きなら null)。 */
export interface HideOutlineItem {
  readonly id: string | null;
  readonly vertices: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
  readonly enabled: boolean;
  readonly selected: boolean;
}

/** 線の見た目。 */
export interface HideOutlineStyle {
  readonly widthPx: number;
  readonly dashed: boolean;
  readonly halo: boolean;
}

/** three の Plane の形 [nx, ny, nz, constant](n · p + constant ≥ 0 を残す)。 */
export type HideClipPlane = readonly [number, number, number, number];

/** 下書きが描ける形か(閉じていて頂点が 3 個以上)。 */
function drawableDraft(d: HideOutlineDraft): boolean {
  return d.closed && d.vertices.length >= 3;
}

/** 描く項目: 一覧の順。直している立体はその位置で下書きの形に置き換え、新しい下書きは末尾に足す。閉じていない下書きは描かない。 */
export function hideOutlineItems(state: HideVolumeLayerState): HideOutlineItem[] {
  const d = state.draft;
  const fromDraft = (x: HideOutlineDraft): HideOutlineItem => ({ id: x.id, vertices: x.vertices, bottom: x.bottom, top: x.top, enabled: true, selected: true });
  const out: HideOutlineItem[] = [];
  for (const v of state.volumes) {
    if (d !== null && d.id !== null && d.id === v.id) {
      if (drawableDraft(d)) out.push(fromDraft(d));
      continue;
    }
    out.push({ id: v.id, vertices: v.vertices, bottom: v.bottom, top: v.top, enabled: v.enabled, selected: v.id === state.selectedId });
  }
  if (d !== null && d.id === null && drawableDraft(d)) out.push(fromDraft(d));
  return out;
}

/** 上面を描くか(上面が底面より高いときだけ)。 */
export function hideOutlineHasTop(item: Pick<HideOutlineItem, 'bottom' | 'top'>): boolean {
  return item.top > item.bottom;
}

/** 線分の端点(origin からの相対 m)。底面の閉じた多角形・上面の閉じた多角形・頂点ごとの縦の辺。上面が底面より高くなければ底面だけ。 */
export function hideOutlineSegments(item: Pick<HideOutlineItem, 'vertices' | 'bottom' | 'top'>, origin: Vec3): Float32Array {
  const verts = item.vertices.slice(0, HIDE_MAX_VERTICES);
  const n = verts.length;
  const top = hideOutlineHasTop(item);
  const out = new Float32Array(n * (top ? 3 : 1) * 6);
  const zb = item.bottom - origin[2];
  const zt = item.top - origin[2];
  let k = 0;
  const put = (x: number, y: number, z: number): void => {
    out[k++] = x;
    out[k++] = y;
    out[k++] = z;
  };
  const rel = verts.map(([x, y]) => [x - origin[0], y - origin[1]] as const);
  for (const z of top ? [zb, zt] : [zb]) {
    rel.forEach(([x, y], i) => {
      const [nx, ny] = rel[(i + 1) % n]!;
      put(x, y, z);
      put(nx, ny, z);
    });
  }
  if (top) {
    for (const [x, y] of rel) {
      put(x, y, zb);
      put(x, y, zt);
    }
  }
  return out;
}

/** 線の見た目: 選んでいれば 3 px で縁あり、でなければ入切で 2 / 1.5 px。切っていれば点線。 */
export function hideOutlineStyle(item: Pick<HideOutlineItem, 'enabled' | 'selected'>): HideOutlineStyle {
  return { widthPx: item.selected ? HIDE_OUTLINE_PX.selected : item.enabled ? HIDE_OUTLINE_PX.on : HIDE_OUTLINE_PX.off, dashed: !item.enabled, halo: item.selected };
}

/** 切り取りの平面: クロップの箱があれば 6 枚、奥行きのスラブがあれば 2 枚(POI の印の出し方と同じ範囲を残す。詳細設計 §10.15.4)。 */
export function hideClipPlanes(box: CropBox | null, depth: DepthSlab | null): HideClipPlane[] {
  const out: HideClipPlane[] = [];
  if (box !== null) {
    const axes = cropAxes(box);
    axes.forEach((u, i) => {
      const h = box.size[i]! / 2;
      const uc = u[0] * box.center[0] + u[1] * box.center[1] + u[2] * box.center[2];
      out.push([u[0], u[1], u[2], h - uc], [-u[0], -u[1], -u[2], h + uc]);
    });
  }
  if (depth !== null) out.push(...depthClipPlanes(depth));
  return out;
}
