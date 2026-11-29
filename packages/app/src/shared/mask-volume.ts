// マスクの区画の形の換算(詳細設計 §73.1)。core の区画(Volume)と、スペースクリアと同じ編集の形(姿勢と局所の多角形・下・上)を行き来する純関数。
// 読むときはどの向きも姿勢へ直し、書くときは姿勢の角から向きを選ぶ。形の項目(orientation・plane・shape・zBottom・zTop)のほかは元の物を持ち続ける。
// core は幾何の入口(be-core.ts)だけを通して読む。three・DOM・Node に触らない。
import { newVolumeProcesses, rectPolygon, volumeOrientation, type Volume, type VolumePanorama, type VolumePointCloud, type VolumeShape } from './be-core.ts';
import { HIDE_VOLUME_VERSION, hidePolygonCentroid, hideRectFrame, isHideLocalRect, type HideVertex, type HideVolume } from './hide-volume.ts';
import { applyHideMat3, canonicalHideOrientation, hideLocalToSite, hideOrientationMatrix, roundHideOrigin, transposeHideMat3, type HideMat3, type HidePose } from './hide-volume-pose.ts';
import type { Vec3 } from './node-box.ts';

/** 編集の形(HideSessionShape と同じ並び。§73.1)。 */
export interface MaskShape extends HidePose {
  readonly kind: 'rect' | 'polygon';
  /** 局所の x・y。 */
  readonly vertices: readonly HideVertex[];
  /** 局所の Z の下端・上端。 */
  readonly bottom: number;
  readonly top: number;
}

type Point2 = readonly [number, number];
type Writable = { -readonly [K in keyof Volume]: Volume[K] };

/** 形の項目のキー(これ以外は知らない項目として残す)。 */
const SHAPE_KEYS: readonly string[] = ['type', 'points', 'center', 'width', 'depth', 'rotationDeg'];
const PLANE_KEYS: readonly string[] = ['origin', 'headingDeg', 'u', 'w'];

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(isNumber);

/** 角 → 寄せた向き(スペースクリアのセッションの決まり。§62.25.2)。 */
const canonical = (deg: Vec3): Vec3 => canonicalHideOrientation(hideOrientationMatrix(deg));

/** 知らない項目だけを残した写し。 */
function extrasOf(value: object | undefined, known: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (value === undefined) return out;
  for (const [k, v] of Object.entries(value)) if (!known.includes(k)) out[k] = v;
  return out;
}

/**
 * core の局所の多角形を姿勢へ置く(§73.1)。core の局所 (a, b, w) は、サイト座標で frameOrigin + R (a, b, w)(R は姿勢の行列)に当たる。
 * 基準の点 = anchor を丸めた点。局所の形は、frameOrigin と基準の点の差 d = Rᵀ (frameOrigin − 基準の点) だけずらす(頂点は d の x・y、下・上は d の z)。
 */
function placeShape(rect: boolean, orientationDeg: Vec3, anchor: Vec3, frameOrigin: Vec3, points: readonly Point2[], w0: number, w1: number): MaskShape {
  const origin = roundHideOrigin(anchor);
  const d = applyHideMat3(transposeHideMat3(hideOrientationMatrix(orientationDeg)), [frameOrigin[0] - origin[0], frameOrigin[1] - origin[1], frameOrigin[2] - origin[2]]);
  const vertices = points.map(([a, b]): HideVertex => [a + d[0], b + d[1]]);
  // 矩形は局所の軸に沿うときだけ矩形のまま(垂直・自由で rotationDeg が 0 でない矩形は多角形で編集する)。
  return { kind: rect && isHideLocalRect(vertices) ? 'rect' : 'polygon', origin, orientationDeg, vertices, bottom: w0 + d[2], top: w1 + d[2] };
}

/** 形の局所の多角形(rect は rectPolygon の 4 頂点。(−幅/2, −奥行/2) の隅から反時計回り)。 */
function polygonOf(shape: VolumeShape): readonly Point2[] {
  return shape.type === 'rect' ? rectPolygon([shape.center[0], shape.center[1]], shape.width, shape.depth, shape.rotationDeg) : shape.points;
}

/** core の区画 → 編集の形(§73.1 の表)。向きに合う plane が無いなど読めなければ null(投げない)。 */
export function maskShapeOf(volume: Volume): MaskShape | null {
  const shape = volume.shape;
  const rect = shape.type === 'rect';
  const plane = volume.plane as Record<string, unknown> | undefined;
  switch (volumeOrientation(volume)) {
    case 'horizontal': {
      if (shape.type === 'rect') {
        // 矩形は中心を基準に、矩形の角を Z の角にする(局所では軸に沿った矩形)。
        const at: Vec3 = [shape.center[0], shape.center[1], 0];
        return placeShape(true, canonical([0, 0, shape.rotationDeg]), [at[0], at[1], volume.zBottom], at, rectPolygon([0, 0], shape.width, shape.depth, 0), volume.zBottom, volume.zTop);
      }
      const c = hidePolygonCentroid(shape.points);
      return placeShape(false, [0, 0, 0], [c[0], c[1], volume.zBottom], [0, 0, 0], shape.points, volume.zBottom, volume.zTop);
    }
    case 'vertical': {
      const at: unknown = plane?.['origin'];
      if (plane === undefined || !isNumber(plane['headingDeg']) || !Array.isArray(at) || !isNumber(at[0]) || !isNumber(at[1])) return null;
      const [ox, oy] = [at[0], at[1]];
      const points = polygonOf(shape);
      const minV = Math.min(...points.map((p) => p[1]));
      // 姿勢 [90, 0, h]: 局所の X = u、Y = 上向き、Z = 面の法線(core の w)。
      return placeShape(rect, canonical([90, 0, plane['headingDeg']]), [ox, oy, minV], [ox, oy, 0], points, volume.zBottom, volume.zTop);
    }
    case 'free': {
      if (plane === undefined || !isVec3(plane['origin']) || !isVec3(plane['u']) || !isVec3(plane['w'])) return null;
      const [o, u, w] = [plane['origin'], plane['u'], plane['w']];
      const v: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
      // 列が u・w × u・w の行列(行優先)。
      const m: HideMat3 = [u[0], v[0], w[0], u[1], v[1], w[1], u[2], v[2], w[2]];
      return placeShape(rect, canonicalHideOrientation(m), o, o, polygonOf(shape), volume.zBottom, volume.zTop);
    }
  }
}

/**
 * 局所の形 → core の形(矩形は局所の中心と大きさ。rotationDeg は渡した値)。site は局所の (x, y) → 形の座標。
 * 矩形で書くのは、局所の軸に沿う矩形(isHideLocalRect)のときだけ。局所で回った矩形は、回りを落とさないよう多角形で書く(§73.1.4)。
 */
function shapeFrom(shape: MaskShape, extras: Record<string, unknown>, rotationDeg: number, site: (p: HideVertex) => Point2): VolumeShape {
  const frame = shape.kind === 'rect' && isHideLocalRect(shape.vertices) ? hideRectFrame(shape.vertices) : null;
  if (frame !== null) return { ...extras, type: 'rect', center: site(frame.center), width: frame.width, depth: frame.depth, rotationDeg };
  return { ...extras, type: 'polygon', points: shape.vertices.map(site) };
}

/**
 * 形の項目(orientation・plane・shape・zBottom・zTop)だけを置き換えた区画(§73.1)。ほかの項目は元の物をそのまま持つ。
 * 向きは姿勢の角で選ぶ: X・Y が 0 なら水平、X が 90 で Y が 0 なら垂直(headingDeg = Z)、ほかは自由(u・w は姿勢の行列の 1 列目・3 列目)。
 */
export function applyMaskShape(volume: Volume, shape: MaskShape): Volume {
  const [ax, ay, az] = shape.orientationDeg;
  const o = shape.origin;
  const shapeExtras = extrasOf(volume.shape, SHAPE_KEYS);
  const planeExtras = extrasOf(volume.plane, PLANE_KEYS);
  const out: Writable = { ...volume };
  if (ax === 0 && ay === 0) {
    out.shape = shapeFrom(shape, shapeExtras, az, (p) => {
      const s = hideLocalToSite(shape, [p[0], p[1], 0]);
      return [s[0], s[1]];
    });
    out.zBottom = o[2] + shape.bottom;
    out.zTop = o[2] + shape.top;
    // 水平は向きを省いた形と同じ。元が向きを持っていたときだけ 'horizontal' を書く。
    if (volume.orientation !== undefined) out.orientation = 'horizontal';
    delete out.plane;
    return out;
  }
  if (ax === 90 && ay === 0) {
    // core の (u, v, w) = (x, y + 基準の点の z, z)。面の点は基準の点の x・y。
    out.orientation = 'vertical';
    out.plane = { ...planeExtras, origin: [o[0], o[1]], headingDeg: az };
    out.shape = shapeFrom(shape, shapeExtras, 0, (p) => [p[0], p[1] + o[2]]);
  } else {
    const r = hideOrientationMatrix(shape.orientationDeg);
    out.orientation = 'free';
    out.plane = { ...planeExtras, origin: [o[0], o[1], o[2]], u: [r[0], r[3], r[6]], w: [r[2], r[5], r[8]] };
    out.shape = shapeFrom(shape, shapeExtras, 0, (p) => [p[0], p[1]]);
  }
  out.zBottom = shape.bottom;
  out.zTop = shape.top;
  return out;
}

const same3 = (a: Vec3, b: Vec3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** 2 つの形が同じか(数値は ===)。保存で「形を触っていない」を見分ける(§73.1)。 */
export function sameMaskShape(a: MaskShape, b: MaskShape): boolean {
  if (a.kind !== b.kind || a.bottom !== b.bottom || a.top !== b.top || !same3(a.origin, b.origin) || !same3(a.orientationDeg, b.orientationDeg)) return false;
  if (a.vertices.length !== b.vertices.length) return false;
  return a.vertices.every((p, i) => p[0] === b.vertices[i]![0] && p[1] === b.vertices[i]![1]);
}

/** 新しい区画(§73.1)。処理は core の newVolumeProcesses() を既定に、渡した値で上書きする。 */
export function newMaskVolume(id: string, name: string, shape: MaskShape, processes?: { readonly panorama?: VolumePanorama; readonly pointCloud?: VolumePointCloud }): Volume {
  const defaults = newVolumeProcesses();
  const base: Volume = {
    id,
    name,
    shape: { type: 'polygon', points: [] },
    zBottom: 0,
    zTop: 0,
    panorama: processes?.panorama ?? { ...defaults.panorama },
    pointCloud: processes?.pointCloud ?? { ...defaults.pointCloud },
  };
  return applyMaskShape(base, shape);
}

/** 編集のセッションを始めるための立体(startEditSession へ渡す。version 2、enabled は偽。§73.1)。 */
export function maskEditTarget(id: string, name: string, shape: MaskShape): HideVolume {
  return { id, name, version: HIDE_VOLUME_VERSION, origin: shape.origin, orientationDeg: shape.orientationDeg, shape: shape.kind, vertices: shape.vertices, bottom: shape.bottom, top: shape.top, enabled: false };
}
