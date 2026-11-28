// スペースクリアを置いて整えるセッションの状態・遷移・保存の条件と理由、形状編集と高さの幾何、ポリゴン化、移動回転と再配置の式(詳細設計 §62.15〜§62.17)。
// 移植元は mmview2 の pc-hide-volume-session.service.ts・pc-hide-volume-session-model.ts(状態と遷移)・pc-hide-volume-geometry.ts・pc-hide-volume-transform.ts(幾何)・pc-hide-volume-model.ts(定数)。
// 状態は不変の値 HideSession で持ち、遷移は全部このファイルの純関数にする(signal に載せるのは HideVolumeService、入力を遷移へ替えるのは hide-volume-handles.ts)。
// 形は姿勢(基準の点・向き)と局所の形で持ち、移動・回転・再配置は姿勢だけを変える(詳細設計 §62.25.5。手本は mmview2 pc-hide-volume-transform.ts)。
// three のオブジェクトには触らない(回転は角と 3×3 の行列で受ける)。
import { HIDE_VOLUME_LIMITS, HIDE_VOLUME_VERSION, hidePolygonCentroid, hideRectFrame, hideRectVertices, isHideVolumeName, type HideVertex, type HideVolume, type HideVolumeShape } from '../../shared/hide-volume.ts';
import {
  applyHideMat3,
  canonicalHideOrientation,
  hideAxisAngleMatrix,
  hideLocalToSite,
  hideOrientationMatrix,
  multiplyHideMat3,
  roundHideAngle,
  roundHideOrigin,
  type HideMat3,
  type HidePose,
} from '../../shared/hide-volume-pose.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { DEFAULT_RELOCATION, nextRelocation, type RelocationAction } from '../app/model3d/model3d-ui.ts';
import { polygonArea, validatePolygon, type Vec2 } from '../volume/polygon.ts';
import type { RelocationPivot, RelocationSettings } from './model3d/relocation.ts';

/** セッションの定数(mmview2 pc-hide-volume-model.ts と同じ値。詳細設計 §62.15.1)。 */
export const HIDE_SESSION = {
  /** 置く矩形の辺(m)と高さ(m)。 */
  rectSide: 2,
  rectHeight: 1,
  /** 矩形の辺の下限(m)。 */
  minRectSide: 0.05,
  /** 高さの下限(m)。 */
  minHeight: HIDE_VOLUME_LIMITS.minHeight,
  /** 面積の下限(㎡)。 */
  minArea: 0.01,
  /** 座標の丸め(m)と角度の丸め(度)。 */
  coordStep: 0.001,
  angleStep: 0.1,
  /** 移動量(mm)・回転量(度)の既定。 */
  moveStepMm: 10,
  rotateStepDeg: 15,
  /** 置き場所を拾う距離の上限(m)。 */
  pickMaxM: 1000,
  /** 頂点の上限と下限。 */
  maxVertices: HIDE_VOLUME_LIMITS.maxVertices,
  minVertices: HIDE_VOLUME_LIMITS.minVertices,
} as const;

/** 操作のモード。 */
export type HideOpMode = 'move' | 'rotate' | 'relocate' | 'shape' | 'attributes';
/** 座標系(効くのは移動・回転。矩形・多角形とも)。 */
export type HideSpace = 'site' | 'object';
/** 知らせの行の理由(近すぎる頂点も自己交差にまとめる。§62.16)。 */
export type HideNotice = 'intersect' | 'vertexLimit' | 'minVertices';
/** [保存]を押せない理由。 */
export type HideSaveBlock = 'notPlaced' | 'invalidShape' | 'nameEmpty' | 'nameTooLong';
/** ショートカットを押せない理由。 */
export type HideShortcutBlock = 'notPlaced';

/** 置いた後の形: 姿勢(基準の点・向き)と局所の頂点・下・上(§62.25.2)。 */
export interface HideSessionShape extends HidePose {
  readonly kind: HideVolumeShape;
  /** 局所の x・y。 */
  readonly vertices: readonly HideVertex[];
  readonly bottom: number;
  readonly top: number;
}

/** セッションの状態(詳細設計 §62.15.1)。 */
export interface HideSession {
  readonly kind: 'create' | 'edit';
  /** 直している立体の ID(追加は null)。 */
  readonly targetId: string | null;
  /** 置く前は null。 */
  readonly shape: HideSessionShape | null;
  readonly mode: HideOpMode;
  readonly space: HideSpace;
  /** 入力のままの名前(前後の空白は保存のときに除く)。 */
  readonly name: string;
  /** 選んだ頂点の番号(多角形だけ)。 */
  readonly selected: number | null;
  readonly notice: HideNotice | null;
  readonly moveStepMm: number;
  readonly rotateStepDeg: number;
  readonly relocation: RelocationSettings;
  /** 編集前の立体(追加は null)。 */
  readonly before: HideVolume | null;
}

const roundMm = (v: number): number => Math.round(v * 1000) / 1000;
const roundDeg = (v: number): number => Math.round(v * 10) / 10;
/** 高さ・面積の下限の比べ方の許し(浮動小数の引き算の誤差)。 */
const EPS = 1e-9;

const base = (kind: HideSession['kind'], name: string, shape: HideSessionShape | null, targetId: string | null, before: HideVolume | null): HideSession => ({
  kind,
  targetId,
  shape,
  mode: 'shape',
  space: 'object',
  name,
  selected: null,
  notice: null,
  moveStepMm: HIDE_SESSION.moveStepMm,
  rotateStepDeg: HIDE_SESSION.rotateStepDeg,
  relocation: DEFAULT_RELOCATION,
  before,
});

/** 追加で置く向きの種類(単体試験と呼び手の読みやすさのためだけに返す。状態にも保存にも載せない。詳細設計 §62.25.11)。 */
export type HidePlacementKind = 'floor' | 'ceiling' | 'wall';

/** 水平と垂直の境目の幅(|nz| − hypot(nx, ny) がこれより大きいときだけ水平。mmview2 PC_HIDE_PLACEMENT_EPSILON)。 */
export const HIDE_PLACEMENT_EPSILON = 1e-9;
/** 法線の長さの下限(これ未満は法線なし。mmview2 PC_HIDE_NORMAL_MIN_LENGTH)。 */
export const HIDE_NORMAL_MIN_LENGTH = 1e-6;

/** 面の法線を長さ 1 にする。null・成分が有限の数でない・長さが下限未満なら null(法線なし)。 */
export function hidePlacementNormal(n: Vec3 | null | undefined): Vec3 | null {
  if (n === null || n === undefined) return null;
  const [x, y, z] = n;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const len = Math.hypot(x, y, z);
  return len < HIDE_NORMAL_MIN_LENGTH ? null : [x / len, y / len, z / len];
}

/**
 * 置き方(mmview2 pc-hide-volume-placement.ts の placementOf。§62.25.11): 法線 n(カメラの側を向く。呼び手がそろえる)を長さ 1 にし、
 * 無いか |nz| − hypot(nx, ny) > 幅なら水平(nz > 0 か無いは床、nz < 0 は天井)、それ以外は垂直。
 * 床・垂直は基準の点 = p、天井は p の高さ 1 m 下(引いてから丸める)。向きは水平が 0、垂直が (90, 0, γ)、γ = atan2(hx, −hy) を度にして丸め・寄せた値。
 * 局所の形はどれも中心 (0, 0) の 2 m × 2 m・下 0・上 1。
 */
export function hidePlacementOf(p: Vec3, normal: Vec3 | null = null): { readonly kind: HidePlacementKind; readonly shape: HideSessionShape } {
  const n = hidePlacementNormal(normal);
  if (n === null) return placed('floor', p, p[2], 0);
  const h = Math.hypot(n[0], n[1]);
  if (Math.abs(n[2]) - h > HIDE_PLACEMENT_EPSILON) return n[2] > 0 ? placed('floor', p, p[2], 0) : placed('ceiling', p, p[2] - HIDE_SESSION.rectHeight, 0);
  // 垂直と決まれば h は約 0.707 以上(0 に近い数で割らない)。
  return placed('wall', p, p[2], roundHideAngle((Math.atan2(n[0] / h, -n[1] / h) * 180) / Math.PI));
}

function placed(kind: HidePlacementKind, p: Vec3, originZ: number, gamma: number): { readonly kind: HidePlacementKind; readonly shape: HideSessionShape } {
  const h = HIDE_SESSION.rectSide / 2;
  return {
    kind,
    shape: {
      kind: 'rect',
      origin: roundHideOrigin([p[0], p[1], originZ]),
      orientationDeg: [kind === 'wall' ? 90 : 0, 0, gamma],
      vertices: [
        [-h, -h],
        [h, -h],
        [h, h],
        [-h, h],
      ],
      bottom: 0,
      top: HIDE_SESSION.rectHeight,
    },
  };
}

/** 置く矩形: 押した点 p と面の法線(null は法線なし = 床と同じ)から hidePlacementOf が返す形(p は 0.001 m に丸めない)。 */
export function defaultHideRect(p: Vec3, normal: Vec3 | null = null): HideSessionShape {
  return hidePlacementOf(p, normal).shape;
}

/** 追加のセッション: at が null なら置く前、点なら置いた後(normal はその点の面の法線)。 */
export function startCreateSession(name: string, at: Vec3 | null, normal: Vec3 | null = null): HideSession {
  const s = base('create', name, null, null, null);
  return at === null ? s : placeRect(s, at, normal);
}

/** 編集のセッション: 立体の形の種類・姿勢・頂点・高さ・名前で置いた後。 */
export function startEditSession(volume: HideVolume): HideSession {
  return base('edit', volume.name, { kind: volume.shape, origin: volume.origin, orientationDeg: volume.orientationDeg, vertices: volume.vertices, bottom: volume.bottom, top: volume.top }, volume.id, volume);
}

/** 置く前のときだけ、p と面の法線で矩形を置く(§62.25.11)。 */
export function placeRect(s: HideSession, p: Vec3, normal: Vec3 | null = null): HideSession {
  return s.shape !== null ? s : { ...s, shape: defaultHideRect(p, normal), notice: null };
}

/** モードを替える(置く前は替えない。選んだ頂点は保つ)。 */
export function setMode(s: HideSession, mode: HideOpMode): HideSession {
  if (s.shape === null) return s;
  // 同じモードでも受け付けた遷移として知らせを消す(知らせが無ければ同じ物)。
  if (s.mode === mode) return s.notice === null ? s : { ...s, notice: null };
  return { ...s, mode, notice: null };
}

export function setSpace(s: HideSession, space: HideSpace): HideSession {
  return { ...s, space, notice: null };
}

export function setName(s: HideSession, name: string): HideSession {
  return { ...s, name, notice: null };
}

/** 移動量(mm)。正の有限の数だけ受ける。 */
export function setMoveStep(s: HideSession, mm: number): HideSession {
  return Number.isFinite(mm) && mm > 0 ? { ...s, moveStepMm: mm, notice: null } : s;
}

/** 回転量(度)。正の有限の数だけ受ける。 */
export function setRotateStep(s: HideSession, deg: number): HideSession {
  return Number.isFinite(deg) && deg > 0 ? { ...s, rotateStepDeg: deg, notice: null } : s;
}

/** 再配置の選択肢を 1 つの操作で進める(3D モデルの nextRelocation。「水平にする」の入切 { toggle: 'level' } も受ける)。 */
export function setRelocation(s: HideSession, action: RelocationAction): HideSession {
  return { ...s, relocation: nextRelocation(s.relocation, action), notice: null };
}

/** 頂点を選ぶ(多角形だけ。範囲の外は null と同じ)。 */
export function selectVertex(s: HideSession, index: number | null): HideSession {
  if (s.shape === null || s.shape.kind !== 'polygon') return s;
  const selected = index !== null && Number.isInteger(index) && index >= 0 && index < s.shape.vertices.length ? index : null;
  return { ...s, selected, notice: null };
}

/** 領域をポリゴンにする: 矩形で形状編集のときだけ、姿勢と局所の頂点を変えずに多角形にする(戻せない)。 */
export function toPolygon(s: HideSession): HideSession {
  if (s.shape === null || s.shape.kind !== 'rect' || s.mode !== 'shape') return s;
  return { ...s, shape: { ...s.shape, kind: 'polygon' }, selected: null, notice: null };
}

/** 形を変えずに知らせだけを置く(拒んだ形の変更)。 */
export function rejectWith(s: HideSession, notice: HideNotice): HideSession {
  return { ...s, notice };
}

/** 形を置き換える(ドラッグの途中と確定。検査は呼び手)。選んだ頂点が範囲の外になったら外す。 */
export function withShape(s: HideSession, shape: HideSessionShape, notice: HideNotice | null = null): HideSession {
  const selected = shape.kind === 'polygon' && s.selected !== null && s.selected < shape.vertices.length ? s.selected : null;
  return { ...s, shape, selected, notice };
}

/** ショートカットを押せない理由(置く前)。 */
export function shortcutBlock(s: HideSession): HideShortcutBlock | null {
  return s.shape === null ? 'notPlaced' : null;
}

/** 区画「点群の表示」の 2 つのチェックを押せない理由(詳細設計 §62.26.6): 主の 3D 表示がパノラマの表示なら 'panorama'、点群の表示なら null(セッションの状態・置く前かによらない)。 */
export function pointDisplayBlock(kind: 'cloud' | 'pano'): 'panorama' | null {
  return kind === 'pano' ? 'panorama' : null;
}

/** 座標系のラジオを出すか: 置いた後で、移動か回転のとき(形の種類によらない)。 */
export function spaceShown(s: HideSession): boolean {
  return s.shape !== null && (s.mode === 'move' || s.mode === 'rotate');
}

/** 名前の誤り(属性編集の欄の下)。 */
export function nameIssue(name: string): 'nameEmpty' | 'nameTooLong' | null {
  const n = [...name.trim()].length;
  if (n === 0) return 'nameEmpty';
  return n > HIDE_VOLUME_LIMITS.maxName ? 'nameTooLong' : null;
}

/** 形が保存の条件(面積 0.01 ㎡以上・高さ 0.01 m 以上)を満たすか。 */
export function shapeSavable(shape: HideSessionShape): boolean {
  return polygonArea(relative(shape.vertices)) >= HIDE_SESSION.minArea - EPS && shape.top - shape.bottom >= HIDE_SESSION.minHeight - EPS;
}

/** [保存]を押せない理由(上から最初に当たったもの)。null なら押せる。 */
export function saveBlock(s: HideSession): HideSaveBlock | null {
  if (s.shape === null) return 'notPlaced';
  if (!shapeSavable(s.shape)) return 'invalidShape';
  return nameIssue(s.name);
}

/** 保存する版 2 の立体(姿勢と局所の形。名前は前後の空白を除く)。置く前は null。 */
export function toSavedVolume(s: HideSession, id: string, enabled: boolean): HideVolume | null {
  if (s.shape === null || !isHideVolumeName(s.name)) return null;
  const { kind, origin, orientationDeg, vertices, bottom, top } = s.shape;
  return { id, name: s.name.trim(), version: HIDE_VOLUME_VERSION, origin, orientationDeg, shape: kind, vertices, bottom, top, enabled };
}

/** 案内文のキー(詳細設計 §62.20.3): 置く前と置いた後の 2 種(モードによらない)。 */
export function hideSessionGuideKey(s: HideSession): string {
  return s.shape === null ? 'hideVolume.editor.guide.beforePlace' : 'hideVolume.editor.guide.placed';
}

// ---- 形状編集の幾何(詳細設計 §62.16。どの関数も局所の値で受けて返す)----

/** 先頭の頂点からの相対の座標(面積と自己交差の判定の桁落ちを避ける)。 */
function relative(vertices: readonly HideVertex[]): Vec2[] {
  const o = vertices[0] ?? [0, 0];
  return vertices.map(([x, y]) => [x - o[0], y - o[1]] as const);
}

/** 視線と局所の平面 z の交点の x・y(視線は局所へ戻したもの)。平行・後ろ・1000 m より遠いなら null。 */
export function rayToFloor(origin: Vec3, dir: Vec3, z: number): Vec2 | null {
  if (Math.abs(dir[2]) < 1e-9) return null;
  const t = (z - origin[2]) / dir[2];
  if (!(t > 0)) return null;
  if (t * Math.hypot(dir[0], dir[1], dir[2]) > HIDE_SESSION.pickMaxM) return null;
  return [origin[0] + dir[0] * t, origin[1] + dir[1] * t];
}

/** 矩形の角の局所の符号(頂点の順。§62.15.1)。 */
const CORNER_SIGNS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

/** 角のドラッグ: 対角を固定し、p を矩形の軸へ写して辺を求める(元の側に留め、0.05 m で止める。丸めない)。矩形でなければ形のまま。 */
export function dragCorner(shape: HideSessionShape, corner: number, p: Vec2): HideSessionShape {
  const frame = shape.kind === 'rect' ? hideRectFrame(shape.vertices) : null;
  const signs = CORNER_SIGNS[corner];
  if (frame === null || signs === undefined) return shape;
  const f = shape.vertices[(corner + 2) % 4]!;
  const u: Vec2 = frame.u;
  const v: Vec2 = [-u[1], u[0]];
  const dx = p[0] - f[0];
  const dy = p[1] - f[1];
  const [su, sv] = signs;
  const width = Math.max(HIDE_SESSION.minRectSide, su * (dx * u[0] + dy * u[1]));
  const depth = Math.max(HIDE_SESSION.minRectSide, sv * (dx * v[0] + dy * v[1]));
  const center: Vec2 = [f[0] + (su * width * u[0] + sv * depth * v[0]) / 2, f[1] + (su * width * u[1] + sv * depth * v[1]) / 2];
  return { ...shape, vertices: hideRectVertices(center, width, depth, frame.deg) };
}

/** 多角形の頂点 i を p(丸めない)へ動かした形。hideShapeIssue が当たればその理由(mmview2 moveVertex)。 */
export function tryMoveVertex(shape: HideSessionShape, i: number, p: Vec2): HideSessionShape | HideNotice {
  if (i < 0 || i >= shape.vertices.length) return shape;
  const vertices = shape.vertices.map((q, k) => (k === i ? ([p[0], p[1]] as const) : q));
  return hideShapeIssue(vertices) ?? { ...shape, vertices };
}

/** 辺 edge(頂点 edge と edge + 1 の間)の後ろに p(丸めない)を入れる。頂点が上限なら 'vertexLimit'、入れた形が成り立たなければその理由。 */
export function insertVertex(shape: HideSessionShape, edge: number, p: Vec2): { readonly shape: HideSessionShape; readonly index: number } | HideNotice {
  if (shape.vertices.length >= HIDE_SESSION.maxVertices) return 'vertexLimit';
  const index = edge + 1;
  const vertices = [...shape.vertices];
  vertices.splice(index, 0, [p[0], p[1]]);
  const issue = hideShapeIssue(vertices);
  return issue ?? { shape: { ...shape, vertices }, index };
}

/** 頂点 i を消す。下限なら 'minVertices'、消した後の形が成り立たなければその理由。成り立てば消した頂点の前の番号を選ぶ。 */
export function removeVertex(shape: HideSessionShape, i: number): { readonly shape: HideSessionShape; readonly selected: number } | HideNotice {
  if (shape.vertices.length <= HIDE_SESSION.minVertices) return 'minVertices';
  const vertices = shape.vertices.filter((_, k) => k !== i);
  const issue = hideShapeIssue(vertices);
  if (issue !== null) return issue;
  return { shape: { ...shape, vertices }, selected: i <= 0 ? 0 : i - 1 };
}

/** 形の判定(§10.4.4 の validatePolygon を閉じた形として当て、自己交差と近すぎる頂点を 'intersect' にまとめる。面積の不足は保存の条件で見るので咎めない)。 */
export function hideShapeIssue(vertices: readonly HideVertex[]): HideNotice | null {
  if (vertices.length > HIDE_SESSION.maxVertices) return 'vertexLimit';
  const issue = validatePolygon(relative(vertices), true);
  return issue === 'intersect' || issue === 'tooClose' ? 'intersect' : null;
}

/** 形の局所の中心 (cx, cy): 矩形は 4 頂点の平均、多角形は面積の重心(面積 0 なら平均)。 */
export function shapeCenter(shape: Pick<HideSessionShape, 'kind' | 'vertices'>): Vec2 {
  const vs = shape.vertices;
  const n = vs.length;
  if (n === 0) return [0, 0];
  if (shape.kind !== 'rect') return hidePolygonCentroid(vs);
  const o = vs[0]!;
  let mx = 0;
  let my = 0;
  for (const [x, y] of vs) {
    mx += x - o[0];
    my += y - o[1];
  }
  return [o[0] + mx / n, o[1] + my / n];
}

/** c を通る局所 Z の線と視線(局所へ戻したもの)の最近接点の局所 Z。視線の局所 Z に直交する成分が sin 15° 未満・最近接点がカメラの後ろなら null(mmview2 closestZOnVerticalLine)。 */
export function closestZOnVertical(c: Vec2, origin: Vec3, dir: Vec3): number | null {
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(len > 0)) return null;
  const d: Vec3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  const horizontal = Math.hypot(d[0], d[1]);
  if (horizontal < Math.sin((15 * Math.PI) / 180)) return null;
  // 視線 O + t d と鉛直線 C + s e(e = (0, 0, 1)、C は z = 0)の最近接点。
  const w: Vec3 = [origin[0] - c[0], origin[1] - c[1], origin[2]];
  const b = d[2];
  const dw = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];
  const ew = w[2];
  const den = 1 - b * b;
  const t = (b * ew - dw) / den;
  if (t < 0) return null;
  return (ew - b * dw) / den;
}

/** 画面の 1 px の長さ(m)。平行投影は見える高さ ÷ 画面の高さ、透視は 2 × 距離 × tan(縦の画角 / 2) ÷ 画面の高さ(mmview2 cameraMetersPerPixel)。 */
export function metersPerPx(camera: { readonly fov: number; readonly orthoHeight?: number | null }, heightPx: number, distance: number): number {
  if (!(heightPx > 0)) return 0;
  if (camera.orthoHeight !== undefined && camera.orthoHeight !== null) return camera.orthoHeight / heightPx;
  return (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / heightPx;
}

/** 高さのドラッグ: 高さ h = max(0.01, round(top0 + delta − bottom, 0.001))、上面 = bottom + h。 */
export function topFromDrag(shape: HideSessionShape, top0: number, delta: number): HideSessionShape {
  const h = Math.max(HIDE_SESSION.minHeight, roundMm(top0 + delta - shape.bottom));
  return { ...shape, top: roundMm(shape.bottom + h) };
}

/** 底面の垂直変形: 高さ h = max(0.01, round(top − (bottom0 + delta), 0.001))、底面 = top − h(上面は動かさない)。 */
export function bottomFromDrag(shape: HideSessionShape, bottom0: number, delta: number): HideSessionShape {
  const h = Math.max(HIDE_SESSION.minHeight, roundMm(shape.top - (bottom0 + delta)));
  return { ...shape, bottom: roundMm(shape.top - h) };
}

/** 面の局所 Z(底面は下、上面は上)。 */
export function hideFaceZ(shape: Pick<HideSessionShape, 'bottom' | 'top'>, face: 'bottom' | 'top'): number {
  return face === 'top' ? shape.top : shape.bottom;
}

// ---- 移動・回転・再配置(詳細設計 §62.17・§62.25.5)----

/** 局所とサイトの点の組。 */
export interface HideLocalSitePoint {
  readonly local: Vec3;
  readonly site: Vec3;
}

/** モデル原点: 局所の (cx, cy, 下)(mmview2 modelOriginOf)。局所で決まるので、回しても形の中の同じ所にある。 */
export function hideModelOrigin(shape: HideSessionShape): HideLocalSitePoint {
  const [cx, cy] = shapeCenter(shape);
  const local: Vec3 = [cx, cy, shape.bottom];
  return { local, site: hideLocalToSite(shape, local) };
}

/** 箱の中心: 局所の (cx, cy, (下 + 上) / 2)(mmview2 boxCenterOf)。回転の中心。 */
export function hideBoxCenter(shape: HideSessionShape): HideLocalSitePoint {
  const [cx, cy] = shapeCenter(shape);
  const local: Vec3 = [cx, cy, (shape.bottom + shape.top) / 2];
  return { local, site: hideLocalToSite(shape, local) };
}

/** 代理の物の姿勢: 位置(移動はモデル原点・回転は箱の中心のサイト座標)と向き(形の向き)。 */
export interface HideProxyPose {
  readonly position: Vec3;
  readonly orientationDeg: Vec3;
}

export function hideProxyPose(shape: HideSessionShape, mode: 'move' | 'rotate'): HideProxyPose {
  return { position: (mode === 'move' ? hideModelOrigin(shape) : hideBoxCenter(shape)).site, orientationDeg: shape.orientationDeg };
}

/**
 * 移動(mmview2 translateVolume): d は選んだ座標系の軸の成分で、成分ごとに 0.001 m に丸め、'object' なら R を掛けてサイトの差にし、
 * 基準の点に足して 1e-6 m に丸める。向きと局所の形は変えない。
 */
export function translateHideShape(shape: HideSessionShape, d: Vec3, space: HideSpace): HideSessionShape {
  const r: Vec3 = [roundMm(d[0]), roundMm(d[1]), roundMm(d[2])];
  const delta = space === 'object' ? applyHideMat3(hideOrientationMatrix(shape.orientationDeg), r) : r;
  const o = shape.origin;
  return { ...shape, origin: roundHideOrigin([o[0] + delta[0], o[1] + delta[1], o[2] + delta[2]]) };
}

/** 回転(mmview2 rotateVolumeAbout): サイト座標の単位の軸と角(度)。角を 0.1° に丸め(0 なら同じ物を返す)、箱の中心のまわりに回す。拒まない。 */
export function rotateHideAbout(shape: HideSessionShape, axis: Vec3, deg: number): HideSessionShape {
  const rounded = roundDeg(deg);
  if (rounded === 0) return shape;
  return rotateHideBy(shape, hideAxisAngleMatrix(axis, rounded));
}

/**
 * 回転 S を掛ける(mmview2 rotateVolumeBy): 回す前の箱の中心 c で o′ = c + S (o − c)、R′ = S R。o′ を 1e-6 m に丸め、R′ を角へ戻す。
 * S の角は丸めない(「水平にする」の回転は 0.1° の刻みに乗らない)。局所の形は変えない。
 */
export function rotateHideBy(shape: HideSessionShape, rotation: HideMat3): HideSessionShape {
  const c = hideBoxCenter(shape).site;
  const o = shape.origin;
  const r = applyHideMat3(rotation, [o[0] - c[0], o[1] - c[1], o[2] - c[2]]);
  return {
    ...shape,
    origin: roundHideOrigin([c[0] + r[0], c[1] + r[1], c[2] + r[2]]),
    orientationDeg: canonicalHideOrientation(multiplyHideMat3(rotation, hideOrientationMatrix(shape.orientationDeg))),
  };
}

const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;

/** 欄の移動の ±: 押した軸の成分だけの移動量(mm ÷ 1000 × sign)を、選んだ座標系の軸に沿って translateHideShape で当てる(Z も選んだ座標系の Z)。 */
export function nudgeMove(s: HideSession, axis: 'x' | 'y' | 'z', sign: 1 | -1): HideSession {
  const shape = s.shape;
  if (shape === null) return s;
  const d: [number, number, number] = [0, 0, 0];
  d[AXIS_INDEX[axis]] = (s.moveStepMm / 1000) * sign;
  return withShape(s, translateHideShape(shape, d, s.space));
}

/** 欄の回転の ±: 軸はサイト座標ならサイトの軸、OBJECT 座標なら R の列(局所の軸のサイトでの向き)。回転量 × sign で rotateHideAbout(拒まない)。 */
export function nudgeRotate(s: HideSession, axis: 'x' | 'y' | 'z', sign: 1 | -1): HideSession {
  const shape = s.shape;
  if (shape === null) return s;
  const k = AXIS_INDEX[axis];
  let v: Vec3 = k === 0 ? [1, 0, 0] : k === 1 ? [0, 1, 0] : [0, 0, 1];
  if (s.space === 'object') {
    const r = hideOrientationMatrix(shape.orientationDeg);
    v = [r[k]!, r[3 + k]!, r[6 + k]!];
  }
  const next = rotateHideAbout(shape, v, s.rotateStepDeg * sign);
  return next === shape ? s : withShape(s, next);
}

/** 局所の箱: モデル原点からの、局所の軸に沿った箱(矩形は ±幅/2・±奥行/2、多角形は頂点 − 重心の外接箱、z は 0〜高さ)。 */
export function hideLocalBox(shape: HideSessionShape): { readonly min: Vec3; readonly max: Vec3 } {
  const h = shape.top - shape.bottom;
  const c = shapeCenter(shape);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of shape.vertices) {
    minX = Math.min(minX, x - c[0]);
    minY = Math.min(minY, y - c[1]);
    maxX = Math.max(maxX, x - c[0]);
    maxY = Math.max(maxY, y - c[1]);
  }
  return { min: [minX, minY, 0], max: [maxX, maxY, h] };
}

/** 基準面の板: 基準点が origin 以外のとき、局所の箱のその面の 4 隅を写したサイト座標。origin なら null。 */
export function hidePivotPlate(shape: HideSessionShape, pivot: RelocationPivot): readonly Vec3[] | null {
  if (pivot === 'origin') return null;
  const { min, max } = hideLocalBox(shape);
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const faces: Record<Exclude<RelocationPivot, 'origin'>, readonly Vec3[]> = {
    top: [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    bottom: [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y1, z0],
      [x0, y1, z0],
    ],
    'pos-x': [
      [x1, y0, z0],
      [x1, y1, z0],
      [x1, y1, z1],
      [x1, y0, z1],
    ],
    'neg-x': [
      [x0, y0, z0],
      [x0, y1, z0],
      [x0, y1, z1],
      [x0, y0, z1],
    ],
    'pos-y': [
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    'neg-y': [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
      [x0, y0, z1],
    ],
  };
  const m = hideModelOrigin(shape).local;
  return faces[pivot].map(([x, y, z]) => hideLocalToSite(shape, [m[0] + x, m[1] + y, m[2] + z]));
}

/** 多角形で形状編集以外のモードのときの頂点の印の位置(局所の底面の頂点を写したサイト座標。掴めない)。 */
export function hideMarkerPoints(s: HideSession): readonly Vec3[] {
  if (s.shape === null || s.shape.kind !== 'polygon' || s.mode === 'shape') return [];
  const shape = s.shape;
  return shape.vertices.map(([x, y]) => hideLocalToSite(shape, [x, y, shape.bottom]));
}

/** 再配置の XYZ 軸(§62.17.3): 再配置のモードで置いた後なら、位置がモデル原点のサイト座標・向きが形の向き・寸法が局所の箱の大きさ。ほかは null。 */
export function hideRelocationAxes(s: HideSession): { readonly origin: Vec3; readonly orientationDeg: Vec3; readonly size: Vec3 } | null {
  if (s.shape === null || s.mode !== 'relocate') return null;
  const box = hideLocalBox(s.shape);
  return { origin: hideModelOrigin(s.shape).site, orientationDeg: s.shape.orientationDeg, size: [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]] };
}
