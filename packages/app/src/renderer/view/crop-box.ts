// 点群のクロップの箱の幾何(詳細設計 §10.2・§10.5〜§10.7・§10.9、機能設計 §9.4〜§9.6)。移植元は BE の crop-box.ts で、四元数を鉛直の軸の周りの角へ替え、
// 角の四角と水平の円弧を足し、3 軸の円弧を除いた。逆の変換・内外・ノードの行列・有向の箱と交わり・入れたときの箱(cropBoxAt)・取っ手の置き方と当たり・ドラッグの当て方と色。
// DOM・three・WebGL を持たない純関数だけ。表示だけの箱で、点データ・キャッシュ・PIN・解析には関わらない。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { CROP_MAX_SIZE, CROP_MIN_SIZE, type CropBox } from '../../shared/crop.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { add, cameraMetersPerPx, cross, dot, length, projectToScreen, rightAxis, scale, screenRay, sub, upAxis, viewDirection, type CloudCamera } from './cloud-camera.ts';

export type { CropBox };

// ---- 定数(詳細設計 §10.9。値は実物レビューで決め直す) ----

/** 箱の辺の色(黄)と、カーソルを載せた取っ手の色(辺と同じ黄)。両テーマで同じ(機能設計 §9.5)。 */
export const CROP_EDGE_COLOR = '#f2c94c';
export const CROP_HOVER_COLOR = CROP_EDGE_COLOR;
/** 取っ手の箱の軸ごとの色(X = 赤・Y = 緑・Z = 青)。 */
export const CROP_AXIS_COLORS: readonly [string, string, string] = ['#ff4d4d', '#4dd64d', '#4d8bff'];
/** 角の四角の面と縁(白に暗い縁)。 */
export const CROP_CORNER_FILL = '#ffffff';
export const CROP_CORNER_BORDER = '#333333';
/** 角の四角の一辺と当たり(px)。 */
export const CORNER_SQUARE_PX = 10;
export const CORNER_HIT_PX = 8;
/** 面の丸の直径と当たり(px)。 */
export const FACE_DOT_PX = 14;
export const FACE_HIT_PX = 10;
/** 回転の円弧の半径(px)・折れ線の数・当たり(px)。 */
export const ARC_RADIUS_PX = 70;
export const ARC_SEGMENTS = 16;
export const ARC_HIT_PX = 6;
/** 軸の線の当たり(px)。 */
export const AXIS_HIT_PX = 6;
/** 頂点のホバーで出す回転の取っ手(2D フロアマップの回転の取っ手と同じ見た目。詳細設計 §10.14): 丸の半径・当たり・頂点からの離れ(px)と色(橙)。map-crop.ts の MAP_CROP_ROTATE_* はこれを指す。 */
export const ROTATE_HANDLE_PX = 10;
export const ROTATE_HANDLE_HIT_PX = 12;
export const ROTATE_HANDLE_OFFSET_PX = 30;
export const ROTATE_HANDLE_COLOR = '#f2994a';
/** 頂点のホバーで回転の取っ手の外側に出す垂直変形の取っ手(角の四角の右ドラッグと同じ動き。詳細設計 §10.14): 頂点からの離れ(px。回転の取っ手からさらに 28 px 外)と色(紫)。丸の半径と当たりは回転の取っ手と同じ。 */
export const VERTICAL_HANDLE_OFFSET_PX = ROTATE_HANDLE_OFFSET_PX + 28;
export const VERTICAL_HANDLE_COLOR = '#bb6bd9';
/** 点群に隠れた辺の点線の長さと間隔(m。mmview2 のスペースクリアの立体の PC_HIDE_HIDDEN_DASH_SIZE・PC_HIDE_HIDDEN_GAP_SIZE と同じ。詳細設計 §10.14)。 */
export const CROP_HIDDEN_DASH_M = 0.07;
export const CROP_HIDDEN_GAP_M = 0.05;
/** 軸の線の候補が 2 本以上のとき、押した位置からこれを超えて動いた時点で軸を選ぶ(px)。 */
export const AXIS_DECIDE_PX = 3;
/** 軸の選び直しで、そろい方(余弦の絶対値)の差がこの内なら同じとみなす。 */
export const AXIS_TIE_COS = 0.001;
/** 直線と視線がほぼ平行(この余弦の絶対値を超えると動きが定まらない)。 */
export const PARALLEL_COS = 0.995;
/** 円弧の水平面を真横から見る(鉛直とのなす角の余弦の絶対値がこれ未満)。 */
export const EDGE_ON_COS = Math.sqrt(1 - PARALLEL_COS * PARALLEL_COS);
/** 入れたときの箱の大きさ(m。x・y・高さ。IVION の Crop view と同じ。機能設計 §9.4)。 */
export const CROP_DEFAULT_SIZE: readonly [number, number, number] = [10, 10, 3];
/** 回転の交点が鉛直線からこれ未満なら角が定まらない(m)。 */
const PIVOT_MIN_M = 0.001;

// ---- 箱 ----

/** 角を (−π, π] へ正規化する(角を正規化する唯一の所。詳細設計 §10.2.1)。 */
export function normalizeYaw(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  else if (r > Math.PI) r -= 2 * Math.PI;
  return r;
}

/** 辺の長さを 0.1〜100,000 m へ丸める。 */
export function clampCropSize(n: number): number {
  return Math.min(CROP_MAX_SIZE, Math.max(CROP_MIN_SIZE, n));
}

/** 箱の局所の軸: x = (cos, sin, 0)、y = (−sin, cos, 0)、z = (0, 0, 1)。 */
export function cropAxes(box: CropBox): [Vec3, Vec3, Vec3] {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  return [
    [c, s, 0],
    [-s, c, 0],
    [0, 0, 1],
  ];
}

/** 3 × 4 の行優先の 12 項目の変換。 */
export type Affine12 = readonly number[];

export function applyAffine(m: Affine12, p: Vec3): Vec3 {
  const row = (i: number): number => m[i * 4]! * p[0] + m[i * 4 + 1]! * p[1] + m[i * 4 + 2]! * p[2] + m[i * 4 + 3]!;
  return [row(0), row(1), row(2)];
}

/** 内側か(3 軸とも絶対値が 1 以下。境界を含む。シェーダと同じ)。中心からの差で求めるので原点から遠くても桁を落とさない。 */
export function cropContains(box: CropBox, p: Vec3): boolean {
  const d = sub(p, box.center);
  const axes = cropAxes(box);
  for (let i = 0; i < 3; i++) if (Math.abs((2 * dot(axes[i]!, d)) / box.size[i]!) > 1) return false;
  return true;
}

/** 箱の中(境界を含む)の物だけを残す。箱が無ければ items をそのまま返す(詳細設計 §45.6)。 */
export function filterInCrop<T>(items: readonly T[], box: CropBox | null, at: (item: T) => Vec3): readonly T[] {
  return box === null ? items : items.filter((item) => cropContains(box, at(item)));
}

/**
 * パノラマが箱にかかるか(機能設計 §45.4。2026-11-06)。撮影位置の水平の位置が箱の水平の断面の中(境界を含む)にあり、
 * 床(floorZ)から撮影位置までの縦の線が箱の高さの範囲と重なれば真。箱は鉛直の軸の周りだけ回るので、高さは z で比べる。
 */
export function cropHasPano(box: CropBox, camera: Vec3, floorZ: number): boolean {
  const d = sub(camera, box.center);
  const axes = cropAxes(box);
  for (let i = 0; i < 2; i++) if (Math.abs((2 * dot(axes[i]!, d)) / box.size[i]!) > 1) return false;
  const half = box.size[2]! / 2;
  const lo = Math.min(floorZ, camera[2]);
  const hi = Math.max(floorZ, camera[2]);
  return hi >= box.center[2] - half && lo <= box.center[2] + half;
}

/** 8 頂点(番号のビット 2 が x、1 が y、0 が z の + の側)。 */
export function cropCorners(box: CropBox): Vec3[] {
  const axes = cropAxes(box);
  const out: Vec3[] = [];
  for (let c = 0; c < 8; c++) {
    const s = cornerSigns(c);
    let p = box.center;
    for (let i = 0; i < 3; i++) p = add(p, scale(axes[i]!, (s[i]! * box.size[i]!) / 2));
    out.push(p);
  }
  return out;
}

/** 頂点の番号の 3 つの符号。 */
export function cornerSigns(corner: number): [1 | -1, 1 | -1, 1 | -1] {
  return [corner & 4 ? 1 : -1, corner & 2 ? 1 : -1, corner & 1 ? 1 : -1];
}

/** サイトの箱(軸に沿う)からの箱。角は 0、辺は範囲へ丸める(リセットと、入れたときの箱が定まらないとき。詳細設計 §10.6)。 */
export function cropBoxFromBounds(b: Box3): CropBox {
  return {
    center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2],
    size: [clampCropSize(b.max[0] - b.min[0]), clampCropSize(b.max[1] - b.min[1]), clampCropSize(b.max[2] - b.min[2])],
    yaw: 0,
  };
}

// ---- ノードの行列(詳細設計 §10.5) ----

/**
 * ノード基準の座標 l からクロップの箱の座標への行列 K = C × S × T(行優先の 12 項目)。C は逆の変換、S は site_transform、
 * T はノードの最小の角への平行移動。平行移動の成分は箱の中心からの差で求め、サイト座標の大きさを K に出さない。
 */
export function cropNodeMatrix(box: CropBox, site: AffineMatrix12, nodeMin: Vec3): number[] {
  const axes = cropAxes(box);
  // S × T の平行移動(サイト座標のノードの角)から箱の中心を引く。
  const corner: Vec3 = [
    site[0] * nodeMin[0] + site[1] * nodeMin[1] + site[2] * nodeMin[2] + site[3],
    site[4] * nodeMin[0] + site[5] * nodeMin[1] + site[6] * nodeMin[2] + site[7],
    site[8] * nodeMin[0] + site[9] * nodeMin[1] + site[10] * nodeMin[2] + site[11],
  ];
  const t = sub(corner, box.center);
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = scale(axes[i]!, 2 / box.size[i]!);
    for (let j = 0; j < 3; j++) out.push(a[0] * site[j]! + a[1] * site[4 + j]! + a[2] * site[8 + j]!);
    out.push(dot(a, t));
  }
  return out;
}

// ---- 有向の箱と交わり(詳細設計 §10.6) ----

/** 有向の箱(中心・単位の 3 軸・半分の辺の長さ)。 */
export interface OrientedBox {
  readonly center: Vec3;
  readonly axes: readonly [Vec3, Vec3, Vec3];
  readonly half: Vec3;
}

export function cropOriented(box: CropBox): OrientedBox {
  return { center: box.center, axes: cropAxes(box), half: scale(box.size, 0.5) };
}

/** データセット座標の箱を site_transform で移した有向の箱(中心は行列を当てた点、軸は 3 列を正規化、半分の辺 × 列の長さ)。 */
export function nodeOriented(box: Box3, m: AffineMatrix12): OrientedBox {
  const c: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  const center = applyAffine(m, c);
  const axes: Vec3[] = [];
  const half: number[] = [];
  for (let j = 0; j < 3; j++) {
    const col: Vec3 = [m[j]!, m[4 + j]!, m[8 + j]!];
    const len = length(col);
    axes.push(len === 0 ? [0, 0, 0] : scale(col, 1 / len));
    half.push(((box.max[j]! - box.min[j]!) / 2) * len);
  }
  return { center, axes: [axes[0]!, axes[1]!, axes[2]!], half: [half[0]!, half[1]!, half[2]!] };
}

/** 箱どうしが交わるか(両方の 3 軸と、その外積の 9 軸の分離軸の判定。外積が 0 に近い軸は使わない。境界で接する箱は交わる)。 */
export function boxesIntersect(a: OrientedBox, b: OrientedBox): boolean {
  const t = sub(b.center, a.center);
  const axes: Vec3[] = [...a.axes, ...b.axes];
  for (const u of a.axes) {
    for (const v of b.axes) {
      const c = cross(u, v);
      if (length(c) > 1e-9) axes.push(c);
    }
  }
  const radius = (box: OrientedBox, l: Vec3): number => box.axes.reduce((s, ax, i) => s + Math.abs(dot(ax, l)) * box.half[i]!, 0);
  for (const l of axes) {
    if (Math.abs(dot(t, l)) > radius(a, l) + radius(b, l)) return false;
  }
  return true;
}

// ---- 視錐台(平行投影の LOD の判定と試験が使う。詳細設計 §53.8) ----

/**
 * 視錐台の 8 頂点(近平面の 4 つ、遠平面の 4 つ。どちらも (右, 上) の符号が (−,−)(+,−)(+,+)(−,+) の順)。width・height は描く面の px。
 * 平行投影は半高・半幅を縮尺 × 高さ・幅 ÷ 2 にした直方体(詳細設計 §53.8)。
 */
export function frustumCorners(cam: CloudCamera, width: number, height: number, near: number, far: number): Vec3[] {
  const f = viewDirection(cam);
  const r = rightAxis(cam.yaw);
  const u = upAxis(cam.yaw, cam.pitch);
  const tanV = Math.tan((cam.fov * Math.PI) / 360);
  const aspect = Math.max(1, width) / Math.max(1, height);
  const out: Vec3[] = [];
  for (const d of [near, far]) {
    const c = add(cam.position, scale(f, d));
    const hv = cam.orthoMpp !== undefined ? (cam.orthoMpp * Math.max(1, height)) / 2 : d * tanV;
    const hh = hv * aspect;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      out.push(add(c, add(scale(r, sx * hh), scale(u, sy * hv))));
    }
  }
  return out;
}

const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));

// ---- 入れたときの箱(詳細設計 §10.6) ----

/**
 * 入れたときの箱(cropBoxAt): 中心を center、3 辺を CROP_DEFAULT_SIZE、角を 0 にした箱(機能設計 §9.4。2026-11-06)。サイトの箱は見ない。
 * 呼び手(SiteViewController.initialCropBox)が、一人称ならカメラの位置、オービットなら注視点を center に渡す。
 */
export function cropBoxAt(center: Vec3): CropBox {
  return { center: [center[0], center[1], center[2]], size: [...CROP_DEFAULT_SIZE], yaw: 0 };
}

// ---- 取っ手(詳細設計 §10.7) ----

export type CropHandle =
  | { readonly kind: 'corner'; readonly corner: number }
  | { readonly kind: 'face'; readonly axis: 0 | 1 | 2; readonly sign: 1 | -1 }
  | { readonly kind: 'arc' }
  | { readonly kind: 'axis'; readonly axis: 0 | 1 | 2 }
  /** 頂点のホバーで出す Z 軸まわりの回転の取っ手(corner はその頂点の番号。詳細設計 §10.14)。 */
  | { readonly kind: 'rotate'; readonly corner: number }
  /** 頂点のホバーで回転の取っ手の外側に出す垂直変形の取っ手(角の四角の右ドラッグと同じ動き。詳細設計 §10.14)。 */
  | { readonly kind: 'vertical'; readonly corner: number };

/** 頂点のホバーで出す取っ手(回転・垂直変形)か。 */
export function isCornerHoverHandle(h: CropHandle): h is { readonly kind: 'rotate' | 'vertical'; readonly corner: number } {
  return h.kind === 'rotate' || h.kind === 'vertical';
}

/** ギズモ(XYZ の軸の線・回転の円弧・XYZ の面の丸)か。設定 cropGizmo が偽の間は出さない(詳細設計 §10.14.4。面の丸は 2026-11-07 ユーザー指示で足した)。 */
export function isCropGizmo(h: CropHandle): boolean {
  return h.kind === 'axis' || h.kind === 'arc' || h.kind === 'face';
}

export function sameHandle(a: CropHandle | null, b: CropHandle | null): boolean {
  if (a === null || b === null || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'corner':
    case 'rotate':
    case 'vertical':
      return a.corner === (b as typeof a).corner;
    case 'face':
      return a.axis === (b as typeof a).axis && a.sign === (b as typeof a).sign;
    case 'axis':
      return a.axis === (b as typeof a).axis;
    case 'arc':
      return true;
  }
}

const AXIS_NAMES = ['x', 'y', 'z'] as const;
const sign = (s: number): string => (s > 0 ? '+' : '-');

/** 取っ手の名前(試験の口が返す。corner:+-+・face:x+・arc・axis:z・rotate:+-+)。 */
export function cropHandleId(h: CropHandle): string {
  switch (h.kind) {
    case 'corner':
      return `corner:${cornerSigns(h.corner).map(sign).join('')}`;
    case 'rotate':
      return `rotate:${cornerSigns(h.corner).map(sign).join('')}`;
    case 'vertical':
      return `vertical:${cornerSigns(h.corner).map(sign).join('')}`;
    case 'face':
      return `face:${AXIS_NAMES[h.axis]}${sign(h.sign)}`;
    case 'axis':
      return `axis:${AXIS_NAMES[h.axis]}`;
    case 'arc':
      return 'arc';
  }
}

/** 取っ手の色(角の四角は白、面の丸はその面の向きの軸、軸の線はその軸、円弧は Z。カーソルを載せたものは黄。頂点の回転の取っ手は 2D と同じくいつも橙で、載せると縁を白く太くする)。 */
export function cropHandleColor(h: CropHandle, hover: boolean): string {
  if (h.kind === 'rotate') return ROTATE_HANDLE_COLOR;
  if (h.kind === 'vertical') return VERTICAL_HANDLE_COLOR;
  if (hover) return CROP_HOVER_COLOR;
  switch (h.kind) {
    case 'corner':
      return CROP_CORNER_FILL;
    case 'face':
    case 'axis':
      return CROP_AXIS_COLORS[h.axis];
    case 'arc':
      return CROP_AXIS_COLORS[2];
  }
}

/** 画面の位置(px)。 */
export type Px = readonly [number, number];

/** 取っ手を置く視点(カメラ・描く面の px・近平面 m)。 */
export interface CropViewport {
  readonly cam: CloudCamera;
  readonly width: number;
  readonly height: number;
  readonly near: number;
}

/** 線の取っ手の 1 本(近平面で切った後)。 */
export interface PlacedSegment {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly pa: Px;
  readonly pb: Px;
}

/** 置いた取っ手。点の取っ手(角の四角・面の丸・頂点の回転の取っ手)は point、線の取っ手(円弧・軸の線)は segments を持つ。回転の取っ手は結ぶ線の根(頂点の px)を base に持つ。 */
export interface PlacedCropHandle {
  readonly handle: CropHandle;
  readonly point?: { readonly site: Vec3; readonly px: Px; readonly depth: number };
  readonly segments?: readonly PlacedSegment[];
  readonly base?: Px;
}

/**
 * 取っ手を置いて画面へ写す。順は角の四角(8)・面の丸(6)・回転の円弧(1)・軸の線(3)で、同じ距離の当たりはこの順の先を指す。
 * 点の取っ手は近平面より手前なら出さない。線の取っ手は近平面で切ってから写し、残りが無ければ出さない。円弧は箱の中心の高さに置き(BE と同じ)、箱の中心から
 * カメラへの向きと鉛直のなす角の余弦の絶対値が EDGE_ON_COS 未満なら出さず、中心が近平面より手前でも出さない(半径を画面の px で決められないため)。
 */
export function placeCropHandles(box: CropBox, v: CropViewport): PlacedCropHandle[] {
  const { cam, width, height, near } = v;
  const forward = viewDirection(cam);
  const depthOf = (p: Vec3): number => dot(sub(p, cam.position), forward);
  // 近平面より奥の点だけを写す。
  const project = (p: Vec3): Px => {
    const s = projectToScreen(cam, p, width, height);
    return [s.x, s.y];
  };
  const point = (handle: CropHandle, p: Vec3): PlacedCropHandle | null => {
    const depth = depthOf(p);
    return depth < near ? null : { handle, point: { site: p, px: project(p), depth } };
  };
  const clip = (a: Vec3, b: Vec3): PlacedSegment | null => {
    const da = depthOf(a);
    const db = depthOf(b);
    if (da < near && db < near) return null;
    let p = a;
    let q = b;
    if (da < near) p = lerp(a, b, (near - da) / (db - da));
    if (db < near) q = lerp(b, a, (near - db) / (da - db));
    return { a: p, b: q, pa: project(p), pb: project(q) };
  };
  const line = (handle: CropHandle, points: readonly Vec3[]): PlacedCropHandle | null => {
    const segments: PlacedSegment[] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const s = clip(points[i]!, points[i + 1]!);
      if (s !== null) segments.push(s);
    }
    return segments.length === 0 ? null : { handle, segments };
  };

  const out: (PlacedCropHandle | null)[] = [];
  const axes = cropAxes(box);
  cropCorners(box).forEach((p, corner) => out.push(point({ kind: 'corner', corner }, p)));
  for (const axis of [0, 1, 2] as const) {
    for (const s of [1, -1] as const) out.push(point({ kind: 'face', axis, sign: s }, add(box.center, scale(axes[axis], (s * box.size[axis]) / 2))));
  }
  // 円弧は箱の中心の高さの水平面に置く。平行投影は視点の向きを視線の逆にする(詳細設計 §53.8)。
  const arcCenter: Vec3 = box.center;
  const eye = cam.orthoMpp !== undefined ? scale(forward, -1) : sub(cam.position, arcCenter);
  const eyeLength = length(eye);
  const arcDepth = depthOf(arcCenter);
  if (eyeLength > 0 && Math.abs(eye[2]) / eyeLength >= EDGE_ON_COS && arcDepth >= near) {
    const radius = ARC_RADIUS_PX * cameraMetersPerPx(cam, arcDepth, height);
    const u = dot(axes[0], eye) < 0 ? scale(axes[0], -1) : axes[0];
    const w = dot(axes[1], eye) < 0 ? scale(axes[1], -1) : axes[1];
    const points: Vec3[] = [];
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
      const t = (i / ARC_SEGMENTS) * (Math.PI / 2);
      points.push(add(arcCenter, add(scale(u, radius * Math.cos(t)), scale(w, radius * Math.sin(t)))));
    }
    out.push(line({ kind: 'arc' }, points));
  }
  for (const axis of [0, 1, 2] as const) {
    const h = scale(axes[axis], box.size[axis] / 2);
    out.push(line({ kind: 'axis', axis }, [sub(box.center, h), add(box.center, h)]));
  }
  return out.filter((h): h is PlacedCropHandle => h !== null);
}

/**
 * 頂点 corner の回転の取っ手を置く(詳細設計 §10.14.1)。画面で箱の中心の px から頂点の px へ向かう向き(箱の外側)へ ROTATE_HANDLE_OFFSET_PX 離した所に、
 * 頂点と同じ奥行きで置く(その奥行きの 1 px の長さでカメラの右・上の軸へずらす)。向きの長さが 1e−9 px 未満か、箱の中心が近平面より手前なら画面の上向き。
 * 頂点が近平面より手前なら null(角の四角と同じく出さない)。
 */
export function placeRotateHandle(box: CropBox, corner: number, v: CropViewport): PlacedCropHandle | null {
  return placeHoverHandle(box, { kind: 'rotate', corner }, ROTATE_HANDLE_OFFSET_PX, v);
}

/** 頂点 corner の垂直変形の取っ手を置く(回転の取っ手と同じ向きへ VERTICAL_HANDLE_OFFSET_PX。詳細設計 §10.14.1)。 */
export function placeVerticalHandle(box: CropBox, corner: number, v: CropViewport): PlacedCropHandle | null {
  return placeHoverHandle(box, { kind: 'vertical', corner }, VERTICAL_HANDLE_OFFSET_PX, v);
}

function placeHoverHandle(box: CropBox, handle: { readonly kind: 'rotate' | 'vertical'; readonly corner: number }, offset: number, v: CropViewport): PlacedCropHandle | null {
  const corner = handle.corner;
  const { cam, width, height, near } = v;
  const forward = viewDirection(cam);
  const p = cropCorners(box)[corner];
  if (p === undefined) return null;
  const depth = dot(sub(p, cam.position), forward);
  if (depth < near) return null;
  const base = projectToScreen(cam, p, width, height);
  let dx = 0;
  let dy = -1;
  if (dot(sub(box.center, cam.position), forward) >= near) {
    const c = projectToScreen(cam, box.center, width, height);
    const len = Math.hypot(base.x - c.x, base.y - c.y);
    if (len >= 1e-9) {
      dx = (base.x - c.x) / len;
      dy = (base.y - c.y) / len;
    }
  }
  const m = cameraMetersPerPx(cam, depth, height);
  const ox = dx * offset;
  const oy = dy * offset;
  const site = add(p, add(scale(rightAxis(cam.yaw), ox * m), scale(upAxis(cam.yaw, cam.pitch), -oy * m)));
  return { handle, point: { site, px: [base.x + ox, base.y + oy], depth }, base: [base.x, base.y] };
}

function segmentDistance(p: Px, a: Px, b: Px): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** カーソルから取っ手までの画面の距離(px)。 */
export function handleDistance(h: PlacedCropHandle, cursor: Px): number {
  if (h.point !== undefined) return Math.hypot(cursor[0] - h.point.px[0], cursor[1] - h.point.px[1]);
  let best = Infinity;
  for (const s of h.segments ?? []) best = Math.min(best, segmentDistance(cursor, s.pa, s.pb));
  return best;
}

const PICK_ORDER = { rotate: 0, vertical: 0, corner: 1, face: 2, arc: 3, axis: 4 } as const;
const PICK_RADIUS = { rotate: ROTATE_HANDLE_HIT_PX, vertical: ROTATE_HANDLE_HIT_PX, corner: CORNER_HIT_PX, face: FACE_HIT_PX, arc: ARC_HIT_PX, axis: AXIS_HIT_PX } as const;

/** 当たり: 種類ごとの距離の内で、頂点の回転・垂直変形の取っ手 > 角の四角 > 面の丸 > 円弧 > 軸の線、同じ種類なら画面で近い方、同じ距離なら置いた順の先。 */
export function pickCropHandle(handles: readonly PlacedCropHandle[], cursor: Px): CropHandle | null {
  let best: { handle: CropHandle; order: number; distance: number } | null = null;
  for (const h of handles) {
    const distance = handleDistance(h, cursor);
    if (!(distance <= PICK_RADIUS[h.handle.kind])) continue;
    const order = PICK_ORDER[h.handle.kind];
    if (best === null || order < best.order || (order === best.order && distance < best.distance)) best = { handle: h.handle, order, distance };
  }
  return best?.handle ?? null;
}

/**
 * 押した時の候補(詳細設計 §10.7.1): 当たりが回転の取っ手・角の四角・面の丸・円弧ならその 1 つ。当たりが軸の線なら、距離の内にある軸の線をすべて置いた順で返す
 * (2 本以上なら押した時点では決めず、chooseAxisByDrag で選ぶ)。当たりが無ければ空。
 */
export function pickCropCandidates(handles: readonly PlacedCropHandle[], cursor: Px): PlacedCropHandle[] {
  const picked = pickCropHandle(handles, cursor);
  if (picked === null) return [];
  if (picked.kind !== 'axis') return handles.filter((h) => sameHandle(h.handle, picked)).slice(0, 1);
  return handles.filter((h) => h.handle.kind === 'axis' && handleDistance(h, cursor) <= AXIS_HIT_PX);
}

/**
 * 軸の選び直し(詳細設計 §10.7.1): 画面に写した各軸の線の向きとドラッグの向き(from → to)のなす角の余弦の絶対値をそろい方とし、
 * 最大から AXIS_TIE_COS の内にある候補のうち置いた順の最後(上に描く軸)を選ぶ。画面で長さ 0 の線とドラッグの長さ 0 はそろい方 0。
 */
export function chooseAxisByDrag(candidates: readonly PlacedCropHandle[], from: Px, to: Px): CropHandle | null {
  if (candidates.length === 0) return null;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dl = Math.hypot(dx, dy);
  const scores = candidates.map((h) => {
    const segments = h.segments ?? [];
    if (segments.length === 0 || dl === 0) return 0;
    const a = segments[0]!.pa;
    const b = segments[segments.length - 1]!.pb;
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const ul = Math.hypot(ux, uy);
    return ul === 0 ? 0 : Math.abs(ux * dx + uy * dy) / (ul * dl);
  });
  const best = Math.max(...scores);
  let chosen = 0;
  scores.forEach((score, i) => {
    if (score >= best - AXIS_TIE_COS) chosen = i;
  });
  return candidates[chosen]!.handle;
}

// ---- ドラッグ(詳細設計 §10.7.2) ----

export interface Ray {
  readonly origin: Vec3;
  /** 単位の向き。 */
  readonly dir: Vec3;
}

/** カーソルの光線(透視はカメラの位置から、平行投影は視線に平行。詳細設計 §53.8)。 */
export function cursorRay(cam: CloudCamera, x: number, y: number, width: number, height: number): Ray {
  return screenRay(cam, x, y, width, height);
}

/** 直線 P + t·n(n は単位)と光線の最も近い点の t。平行に近ければ null。 */
function lineParam(p: Vec3, n: Vec3, ray: Ray): number | null {
  const d = ray.dir;
  const b = dot(n, d);
  if (Math.abs(b) > PARALLEL_COS) return null;
  const w = sub(p, ray.origin);
  return (b * dot(w, d) - dot(w, n)) / (1 - b * b);
}

/** 光線と高さ z の水平面の交点。真横から見る・交点がカメラの後ろなら null。 */
function horizontalHit(ray: Ray, z: number): Vec3 | null {
  if (Math.abs(ray.dir[2]) < EDGE_ON_COS) return null;
  const t = (z - ray.origin[2]) / ray.dir[2];
  if (!(t > 0)) return null;
  return add(ray.origin, scale(ray.dir, t));
}

/**
 * ドラッグの当て方: いつも押した時の箱と、押した時・今の光線から求め直す。結果の辺は 0.1〜100,000 m へ丸め、角を正規化する。
 * 定まらない間(直線と光線がほぼ平行、水平面を真横から見る、交点がカメラの後ろ、交点が鉛直線から 1 mm 未満)は null。
 */
/**
 * ドラッグの結果の箱。vertical は角の四角の右ドラッグ(2026-11-07 ユーザー指示): 頂点を通る鉛直線の上で光線に最も近い点の移動量 Δ だけ、その頂点の側の水平の面を上下に動かす(向かいの面・水平の 2 辺・角は変えない)。
 */
export function dragCropBox(start: CropBox, handle: CropHandle, startRay: Ray, ray: Ray, vertical = false): CropBox | null {
  const axes = cropAxes(start);
  switch (handle.kind) {
    case 'face':
    case 'axis': {
      const n = handle.kind === 'face' ? scale(axes[handle.axis], handle.sign) : axes[handle.axis];
      const base = handle.kind === 'face' ? add(start.center, scale(n, start.size[handle.axis] / 2)) : start.center;
      const t0 = lineParam(base, n, startRay);
      const t1 = lineParam(base, n, ray);
      if (t0 === null || t1 === null) return null;
      const delta = t1 - t0;
      if (handle.kind === 'axis') return { ...start, center: add(start.center, scale(n, delta)) };
      const size = [...start.size] as [number, number, number];
      const next = clampCropSize(start.size[handle.axis] + delta);
      size[handle.axis] = next;
      return { ...start, size, center: add(start.center, scale(n, (next - start.size[handle.axis]) / 2)) };
    }
    case 'corner':
    case 'vertical': {
      const signs = cornerSigns(handle.corner);
      const corner = cropCorners(start)[handle.corner]!;
      // 垂直変形の取っ手は角の四角の右ドラッグと同じ式(詳細設計 §10.14.2)。
      if (vertical || handle.kind === 'vertical') {
        const n = scale(axes[2], signs[2]);
        const t0 = lineParam(corner, n, startRay);
        const t1 = lineParam(corner, n, ray);
        if (t0 === null || t1 === null) return null;
        const next = clampCropSize(start.size[2] + (t1 - t0));
        return { ...start, size: [start.size[0], start.size[1], next], center: add(start.center, scale(n, (next - start.size[2]) / 2)) };
      }
      const p0 = horizontalHit(startRay, corner[2]);
      const p1 = horizontalHit(ray, corner[2]);
      if (p0 === null || p1 === null) return null;
      const moved = add(corner, [p1[0] - p0[0], p1[1] - p0[1], 0]);
      // 対角の鉛直の辺(xy)を固定し、局所の x・y で新しい頂点までの長さを辺にする。裏返る分は下限で止める。
      const opposite = sub(sub(start.center, scale(axes[0], (signs[0] * start.size[0]) / 2)), scale(axes[1], (signs[1] * start.size[1]) / 2));
      const rel = sub(moved, opposite);
      const sx = clampCropSize(signs[0] * dot(rel, axes[0]));
      const sy = clampCropSize(signs[1] * dot(rel, axes[1]));
      const c = add(opposite, add(scale(axes[0], (signs[0] * sx) / 2), scale(axes[1], (signs[1] * sy) / 2)));
      return { ...start, center: [c[0], c[1], start.center[2]], size: [sx, sy, start.size[2]] };
    }
    case 'arc':
    case 'rotate': {
      // 円弧は箱の中心の高さ、頂点の回転の取っ手はその頂点の高さの水平面で交点を取る(回す軸はどちらも箱の中心を通る鉛直線。詳細設計 §10.14.2)。
      const z = handle.kind === 'rotate' ? cropCorners(start)[handle.corner]![2] : start.center[2];
      const p0 = horizontalHit(startRay, z);
      const p1 = horizontalHit(ray, z);
      if (p0 === null || p1 === null) return null;
      const r0: [number, number] = [p0[0] - start.center[0], p0[1] - start.center[1]];
      const r1: [number, number] = [p1[0] - start.center[0], p1[1] - start.center[1]];
      if (Math.hypot(r0[0], r0[1]) < PIVOT_MIN_M || Math.hypot(r1[0], r1[1]) < PIVOT_MIN_M) return null;
      const delta = Math.atan2(r1[1], r1[0]) - Math.atan2(r0[1], r0[0]);
      return { ...start, yaw: normalizeYaw(start.yaw + delta) };
    }
  }
}
