// 描画モデルの保存の形(`draw.svdraw`)の検証・読み・書きと、three の押し出しのメッシュの組み立て(詳細設計 §69.3)。
// 中身は mmview2 cad-draw の `draw.json` と同じ three.js の Object3D.toJSON() の形(面の Mesh と辺の LineSegments、頂点は範囲の中心が原点)で、
// 描き直しに要る値を根の userData.svDraw に置く。SiteVantage は userData.svDraw から組み直し、JSON の中のジオメトリは読まない。
import { BufferGeometry, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Shape, Vector2 } from 'three';
import { disposeThreeResources } from './model3d-layer.ts';
import { DRAW_LIMITS, boundsCenter, clampHeight, frameQuaternion, isCcw, polygonArea, polygonPerimeter, roundM, toWorld, type DrawFrame, type DrawOrientation, type DrawShape, type Point2 } from './draw-geometry.ts';

/** 保存するファイルの名前と拡張子。 */
export const DRAW_FILE_NAME = 'draw.svdraw';
export const DRAW_EXTENSION = 'svdraw';
/** 形の印と版。 */
export const DRAW_FORMAT = 'sv-draw';
export const DRAW_FORMAT_VERSION = 1;
/** 保存したモデルの色(mmview2 cad-draw の CAD_DRAW_FACE_COLOR・CAD_DRAW_FACE_OPACITY・CAD_DRAW_EDGE_COLOR)。 */
export const DRAW_FACE_COLOR = 0xffd700;
export const DRAW_FACE_OPACITY = 0.5;
export const DRAW_EDGE_COLOR = 0x4169e1;
/** 根の名前。 */
export const DRAW_OBJECT_NAME = 'sv-draw';

/** ファイル名が描画モデルか(大文字小文字は問わない)。 */
export const isDrawModelFile = (fileName: string): boolean => fileName.toLowerCase().endsWith(`.${DRAW_EXTENSION}`);

/** 描き直しに要る形の値(局所の座標。points は底面の多角形、高さは局所の +Z へ)。 */
export interface DrawSpec {
  readonly shape: DrawShape;
  readonly orientation: DrawOrientation;
  readonly points: readonly Point2[];
  readonly height: number;
}

/** 描画モデルのファイルが読めない(表示の読み込みは invalid の失敗になる)。 */
export class DrawModelFormatError extends Error {
  constructor() {
    super('The drawing model file is not readable.');
    this.name = 'DrawModelFormatError';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** userData.svDraw の値を検証する。形が違えば null。 */
export function parseDrawSpec(value: unknown): DrawSpec | null {
  if (!isRecord(value) || value['format'] !== DRAW_FORMAT || value['version'] !== DRAW_FORMAT_VERSION) return null;
  const shape = value['shape'];
  const orientation = value['orientation'];
  const height = value['height'];
  const points = value['points'];
  if ((shape !== 'polygon' && shape !== 'rect') || (orientation !== 'horizontal' && orientation !== 'vertical')) return null;
  if (!finite(height) || clampHeight(height) === null) return null;
  if (!Array.isArray(points) || points.length < 3 || points.length > DRAW_LIMITS.maxPoints) return null;
  if (shape === 'rect' && points.length !== 4) return null;
  const out: Point2[] = [];
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  return { shape, orientation, points: out, height };
}

/** ファイルのバイト列から形の値を読む。JSON でない・userData.svDraw が無い・形が違えば null。 */
export function readDrawModel(bytes: Uint8Array | ArrayBuffer): DrawSpec | null {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!isRecord(json) || !isRecord(json['object'])) return null;
  const userData = json['object']['userData'];
  return isRecord(userData) ? parseDrawSpec(userData['svDraw']) : null;
}

/** 底面の多角形を反時計回りにした列(押し出しの面を外へ向ける)。 */
export function ccwPoints(points: readonly Point2[]): Point2[] {
  return isCcw(points) ? [...points] : [...points].reverse();
}

/** 押し出しのジオメトリ(局所の XY の多角形を +Z へ height だけ)。 */
export function extrudeGeometry(points: readonly Point2[], height: number): ExtrudeGeometry {
  const shape = new Shape(ccwPoints(points).map(([x, y]) => new Vector2(x, y)));
  return new ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1 });
}

/** 底面と上面の輪郭と縦の辺の線分の頂点(局所。2 点で 1 本)。 */
export function edgePositions(points: readonly Point2[], height: number): number[] {
  const out: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % n]!;
    out.push(ax, ay, 0, bx, by, 0, ax, ay, height, bx, by, height, ax, ay, 0, ax, ay, height);
  }
  return out;
}

/** 保存したモデルの見た目(面の Mesh と辺の LineSegments を持つ Group。userData.svDraw に形の値)。 */
export function buildDrawObject(spec: DrawSpec): Group {
  const root = new Group();
  root.name = DRAW_OBJECT_NAME;
  const faces = new Mesh(extrudeGeometry(spec.points, spec.height), new MeshBasicMaterial({ color: DRAW_FACE_COLOR, opacity: DRAW_FACE_OPACITY, transparent: true, side: DoubleSide, depthWrite: false }));
  faces.name = 'sv-draw-faces';
  const edgeGeometry = new BufferGeometry();
  edgeGeometry.setAttribute('position', new Float32BufferAttribute(edgePositions(spec.points, spec.height), 3));
  const edges = new LineSegments(edgeGeometry, new LineBasicMaterial({ color: DRAW_EDGE_COLOR }));
  edges.name = 'sv-draw-edges';
  root.add(faces, edges);
  root.userData['svDraw'] = specJson(spec);
  return root;
}

/** userData.svDraw に置く値。 */
export function specJson(spec: DrawSpec): Record<string, unknown> {
  return { format: DRAW_FORMAT, version: DRAW_FORMAT_VERSION, shape: spec.shape, orientation: spec.orientation, points: spec.points.map(([x, y]) => [x, y]), height: spec.height };
}

/** ファイルのバイト列(three の toJSON の JSON を UTF-8 で)。組み立てた物は解放する。 */
export function serializeDrawModel(spec: DrawSpec): Uint8Array {
  const root = buildDrawObject(spec);
  root.updateMatrixWorld(true);
  const json = root.toJSON();
  disposeThreeResources(root);
  return new TextEncoder().encode(JSON.stringify(json));
}

/** 保存の値: 配置の位置・向き(サイト座標)と局所の形の値。 */
export interface DrawPlacement {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly quaternion: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
  readonly spec: DrawSpec;
}

/**
 * 保存の値を作る(詳細設計 §69.3)。形の範囲の中心を新しい原点(位置)にし、向きは面の向き、局所の値はスケールで割り戻して 0.001 m に丸める。
 * points と height は面の座標(m。編集で始めた描画はスケールを掛けた値)。
 */
export function drawPlacement(frame: DrawFrame, points: readonly Point2[], height: number, shape: DrawShape, orientation: DrawOrientation, scale: { readonly x: number; readonly y: number; readonly z: number } = { x: 1, y: 1, z: 1 }): DrawPlacement {
  const c = boundsCenter(points);
  const [px, py, pz] = toWorld(frame, c);
  const [qx, qy, qz, qw] = frameQuaternion(frame);
  const sx = scale.x || 1;
  const sy = scale.y || 1;
  const sz = scale.z || 1;
  return {
    position: { x: px, y: py, z: pz },
    quaternion: { x: qx, y: qy, z: qz, w: qw },
    spec: { shape, orientation, points: points.map(([x, y]): Point2 => [roundM((x - c[0]) / sx), roundM((y - c[1]) / sy)]), height: Math.max(DRAW_LIMITS.minHeight, roundM(height / sz)) },
  };
}

/** 題とメモに差し込む値(小数 3 桁の文字列)。 */
export function drawTitleParams(spec: Pick<DrawSpec, 'points' | 'height'>): { readonly area: string; readonly perimeter: string; readonly height: string; readonly width: string; readonly depth: string } {
  const xs = spec.points.map((p) => p[0]);
  const ys = spec.points.map((p) => p[1]);
  return {
    area: polygonArea(spec.points).toFixed(3),
    perimeter: polygonPerimeter(spec.points, true).toFixed(3),
    height: spec.height.toFixed(3),
    width: (Math.max(...xs) - Math.min(...xs)).toFixed(3),
    depth: (Math.max(...ys) - Math.min(...ys)).toFixed(3),
  };
}
