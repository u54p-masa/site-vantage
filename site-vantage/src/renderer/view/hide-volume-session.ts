// スペースクリアを置いて整えるセッションの状態・遷移・保存の条件と理由、形状編集と高さの幾何、ポリゴン化、移動回転と再配置の式(詳細設計 §62.15〜§62.17)。
// 移植元は mmview2 の pc-hide-volume-session.service.ts・pc-hide-volume-session-model.ts(状態と遷移)・pc-hide-volume-geometry.ts・pc-hide-volume-transform.ts(幾何)・pc-hide-volume-model.ts(定数)。
// 状態は不変の値 HideSession で持ち、遷移は全部このファイルの純関数にする(signal に載せるのは HideVolumeService、入力を遷移へ替えるのは hide-volume-handles.ts)。
// three のオブジェクトには触らない(回転・移動は角と位置の数で受ける)。
import { HIDE_VOLUME_LIMITS, hideRectFrame, hideRectVertices, isHideVolumeName, type HideVertex, type HideVolume, type HideVolumeShape } from '../../shared/hide-volume.ts';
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
/** 座標系(効くのは矩形の移動・回転だけ)。 */
export type HideSpace = 'site' | 'object';
/** 知らせの行の理由(近すぎる頂点も自己交差にまとめる。§62.16)。 */
export type HideNotice = 'intersect' | 'vertexLimit' | 'minVertices';
/** [保存]を押せない理由。 */
export type HideSaveBlock = 'notPlaced' | 'invalidShape' | 'nameEmpty' | 'nameTooLong';
/** ショートカットを押せない理由。 */
export type HideShortcutBlock = 'notPlaced';

/** 置いた後の形(サイト座標)。 */
export interface HideSessionShape {
  readonly kind: HideVolumeShape;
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

/** 置く矩形: p を中心にサイトの軸に沿った 2 m × 2 m、底面 p.z・上面 p.z + 1(p は丸めない)。 */
export function defaultHideRect(p: Vec3): HideSessionShape {
  const cx = p[0];
  const cy = p[1];
  const bottom = p[2];
  const h = HIDE_SESSION.rectSide / 2;
  return {
    kind: 'rect',
    vertices: [
      [cx - h, cy - h],
      [cx + h, cy - h],
      [cx + h, cy + h],
      [cx - h, cy + h],
    ],
    bottom,
    top: bottom + HIDE_SESSION.rectHeight,
  };
}

/** 追加のセッション: at が null なら置く前、点なら置いた後。 */
export function startCreateSession(name: string, at: Vec3 | null): HideSession {
  const s = base('create', name, null, null, null);
  return at === null ? s : placeRect(s, at);
}

/** 編集のセッション: 立体の形の種類・頂点・高さ・名前で置いた後。 */
export function startEditSession(volume: HideVolume): HideSession {
  return base('edit', volume.name, { kind: volume.shape, vertices: volume.vertices, bottom: volume.bottom, top: volume.top }, volume.id, volume);
}

/** 置く前のときだけ p を中心に矩形を置く。 */
export function placeRect(s: HideSession, p: Vec3): HideSession {
  return s.shape !== null ? s : { ...s, shape: defaultHideRect(p), notice: null };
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

/** 再配置の選択肢を 1 つの操作で進める(3D モデルの nextRelocation)。「水平にする」は受けない(いつも水平)。 */
export function setRelocation(s: HideSession, action: RelocationAction): HideSession {
  if ('toggle' in action && action.toggle === 'level') return s;
  return { ...s, relocation: nextRelocation(s.relocation, action), notice: null };
}

/** 頂点を選ぶ(多角形だけ。範囲の外は null と同じ)。 */
export function selectVertex(s: HideSession, index: number | null): HideSession {
  if (s.shape === null || s.shape.kind !== 'polygon') return s;
  const selected = index !== null && Number.isInteger(index) && index >= 0 && index < s.shape.vertices.length ? index : null;
  return { ...s, selected, notice: null };
}

/** 領域をポリゴンにする: 矩形で形状編集のときだけ、頂点を変えずに多角形にする(戻せない)。 */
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

/** 座標系のラジオを出すか: 置いた後の矩形で、移動か回転のとき。 */
export function spaceShown(s: HideSession): boolean {
  return s.shape !== null && s.shape.kind === 'rect' && (s.mode === 'move' || s.mode === 'rotate');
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

/** 保存する立体(名前は前後の空白を除く)。置く前は null。 */
export function toSavedVolume(s: HideSession, id: string, enabled: boolean): HideVolume | null {
  if (s.shape === null || !isHideVolumeName(s.name)) return null;
  const { kind, vertices, bottom, top } = s.shape;
  return { id, name: s.name.trim(), shape: kind, vertices, bottom, top, enabled };
}

/** 案内文のキー(詳細設計 §62.20.3): 置く前と置いた後の 2 種(モードによらない)。 */
export function hideSessionGuideKey(s: HideSession): string {
  return s.shape === null ? 'hideVolume.editor.guide.beforePlace' : 'hideVolume.editor.guide.placed';
}

// ---- 形状編集の幾何(詳細設計 §62.16)----

/** 先頭の頂点からの相対の座標(面積と自己交差の判定の桁落ちを避ける)。 */
function relative(vertices: readonly HideVertex[]): Vec2[] {
  const o = vertices[0] ?? [0, 0];
  return vertices.map(([x, y]) => [x - o[0], y - o[1]] as const);
}

/** 視線と水平面 z の交点の x・y。平行・後ろ・1000 m より遠いなら null。 */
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

/** 形の中心: 矩形は 4 頂点の平均、多角形は面積の重心(面積 0 なら平均)。 */
export function shapeCenter(shape: Pick<HideSessionShape, 'kind' | 'vertices'>): Vec2 {
  const vs = shape.vertices;
  const n = vs.length;
  if (n === 0) return [0, 0];
  const o = vs[0]!;
  let mx = 0;
  let my = 0;
  for (const [x, y] of vs) {
    mx += x - o[0];
    my += y - o[1];
  }
  const mean: Vec2 = [o[0] + mx / n, o[1] + my / n];
  if (shape.kind === 'rect') return mean;
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = vs[i]!;
    const [x1, y1] = vs[(i + 1) % n]!;
    const ax = x0 - o[0];
    const ay = y0 - o[1];
    const bx = x1 - o[0];
    const by = y1 - o[1];
    const cross = ax * by - bx * ay;
    a2 += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
  }
  if (Math.abs(a2) < 1e-12) return mean;
  return [o[0] + cx / (3 * a2), o[1] + cy / (3 * a2)];
}

/** c を通る鉛直線と視線の最近接点の Z。視線の水平の成分が sin 15° 未満・最近接点がカメラの後ろなら null(mmview2 closestZOnVerticalLine)。 */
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

// ---- 移動・回転・再配置(詳細設計 §62.17)----

/** 代理の物の姿勢: 位置は底面の高さの中心、向きは矩形なら Z 軸まわりの角(度)、多角形は 0。 */
export interface HideProxyPose {
  readonly position: Vec3;
  readonly deg: number;
}

export function hideProxyPose(shape: HideSessionShape): HideProxyPose {
  const c = shapeCenter(shape);
  const frame = shape.kind === 'rect' ? hideRectFrame(shape.vertices) : null;
  return { position: [c[0], c[1], shape.bottom], deg: frame?.deg ?? 0 };
}

/** 移動(mmview2 translateShape): 矩形は中心、多角形は各頂点に (d.x, d.y) を足して 0.001 m に丸め、底面・上面に d.z を足して丸める。矩形は作り直す。 */
export function translateHideShape(shape: HideSessionShape, d: Vec3): HideSessionShape {
  const bottom = roundMm(shape.bottom + d[2]);
  const top = roundMm(shape.top + d[2]);
  const frame = shape.kind === 'rect' ? hideRectFrame(shape.vertices) : null;
  if (frame !== null) {
    const center: Vec2 = [roundMm(frame.center[0] + d[0]), roundMm(frame.center[1] + d[1])];
    return { ...shape, vertices: hideRectVertices(center, frame.width, frame.depth, frame.deg), bottom, top };
  }
  const vertices = shape.vertices.map(([x, y]) => [roundMm(x + d[0]), roundMm(y + d[1])] as const);
  return { ...shape, vertices, bottom, top };
}

/** (-180, 180] へ寄せる。 */
const wrapDeg = (deg: number): number => {
  const w = ((((deg + 180) % 360) + 360) % 360) - 180;
  return w === -180 ? 180 : w;
};

/**
 * 回転(度。上から見て反時計回りが正。mmview2 rotateShape): 矩形は向きを round(今の角 + deg, 0.1°) にして中心・幅・奥行を保って作り直す。
 * 多角形は重心のまわりに round(deg, 0.1°) 回した頂点を 0.001 m に丸め、自己交差か面積の下限割れなら null。
 */
export function rotateHideShape(shape: HideSessionShape, deg: number): HideSessionShape | null {
  const frame = shape.kind === 'rect' ? hideRectFrame(shape.vertices) : null;
  if (frame !== null) return { ...shape, vertices: hideRectVertices(frame.center, frame.width, frame.depth, wrapDeg(roundDeg(frame.deg + deg))) };
  const c = shapeCenter(shape);
  const r = (roundDeg(deg) * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const vertices = shape.vertices.map(([x, y]) => {
    const lx = x - c[0];
    const ly = y - c[1];
    return [roundMm(c[0] + lx * cos - ly * sin), roundMm(c[1] + lx * sin + ly * cos)] as const;
  });
  if (hideShapeIssue(vertices) !== null || polygonArea(relative(vertices)) < HIDE_SESSION.minArea - EPS) return null;
  return { ...shape, vertices };
}

/**
 * 押した時の形 s0 と代理の姿勢 p0 から、今の姿勢 p の結果(§62.17.1)。移動は translateHideShape(s0, p − p0)、回転は ±180° に収めた角で rotateHideShape。
 * pose は代理へ書き戻す姿勢: 位置は結果の形の hideProxyPose、角は矩形なら結果の向き、多角形なら p0.deg + 丸めた角。多角形の回転を拒めば null。
 */
export function shapeFromProxy(s0: HideSessionShape, p0: HideProxyPose, p: HideProxyPose, mode: 'move' | 'rotate'): { readonly shape: HideSessionShape; readonly pose: HideProxyPose } | null {
  if (mode === 'move') {
    const shape = translateHideShape(s0, [p.position[0] - p0.position[0], p.position[1] - p0.position[1], p.position[2] - p0.position[2]]);
    return { shape, pose: { position: hideProxyPose(shape).position, deg: p0.deg } };
  }
  const deg = roundDeg(wrapDeg(p.deg - p0.deg));
  const shape = rotateHideShape(s0, deg);
  if (shape === null) return null;
  const pose = hideProxyPose(shape);
  return { shape, pose: { position: pose.position, deg: shape.kind === 'rect' ? pose.deg : p0.deg + deg } };
}

/** 欄の移動の ±: 移動量 × sign を、矩形の OBJECT 座標なら矩形の軸、ほかはサイトの軸に沿って足す(Z はいつもサイトの Z)。 */
export function nudgeMove(s: HideSession, axis: 'x' | 'y' | 'z', sign: 1 | -1): HideSession {
  const shape = s.shape;
  if (shape === null) return s;
  const amount = (s.moveStepMm / 1000) * sign;
  if (axis === 'z') return withShape(s, translateHideShape(shape, [0, 0, amount]));
  const frame = shape.kind === 'rect' && s.space === 'object' ? hideRectFrame(shape.vertices) : null;
  let dir: Vec2 = axis === 'x' ? [1, 0] : [0, 1];
  if (frame !== null) dir = axis === 'x' ? frame.u : [-frame.u[1], frame.u[0]];
  return withShape(s, translateHideShape(shape, [dir[0] * amount, dir[1] * amount, 0]));
}

/** 欄の回転の ±(Z 軸だけ): rotateHideShape(回転量 × sign)。多角形で拒めば s のまま。 */
export function nudgeRotate(s: HideSession, sign: 1 | -1): HideSession {
  const shape = s.shape;
  if (shape === null) return s;
  const next = rotateHideShape(shape, s.rotateStepDeg * sign);
  return next === null ? s : withShape(s, next);
}

/** 再配置の局所の箱(代理の物の座標。底面の中心が原点): 矩形は (±幅/2, ±奥行/2, 0〜高さ)、多角形は頂点 − 重心の外接箱 × (0〜高さ)。 */
export function hideLocalBox(shape: HideSessionShape): { readonly min: Vec3; readonly max: Vec3 } {
  const h = shape.top - shape.bottom;
  const frame = shape.kind === 'rect' ? hideRectFrame(shape.vertices) : null;
  if (frame !== null) return { min: [-frame.width / 2, -frame.depth / 2, 0], max: [frame.width / 2, frame.depth / 2, h] };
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

/** 基準面の板: 基準点が origin 以外のとき、局所の箱のその面の 4 隅のサイト座標。origin なら null。 */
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
  const pose = hideProxyPose(shape);
  const r = (pose.deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return faces[pivot].map(([x, y, z]) => [pose.position[0] + x * cos - y * sin, pose.position[1] + x * sin + y * cos, pose.position[2] + z] as const);
}

/** 多角形で形状編集以外のモードのときの頂点の印の位置(底面の高さ。掴めない)。 */
export function hideMarkerPoints(s: HideSession): readonly Vec3[] {
  if (s.shape === null || s.shape.kind !== 'polygon' || s.mode === 'shape') return [];
  const z = s.shape.bottom;
  return s.shape.vertices.map(([x, y]) => [x, y, z] as const);
}

/** 再配置の XYZ 軸(§62.17.3): 再配置のモードで置いた後なら原点(底面の高さの中心)・Z 軸まわりの角・寸法、ほかは null。 */
export function hideRelocationAxes(s: HideSession): { readonly origin: Vec3; readonly deg: number; readonly size: Vec3 } | null {
  if (s.shape === null || s.mode !== 'relocate') return null;
  const pose = hideProxyPose(s.shape);
  const box = hideLocalBox(s.shape);
  return { origin: pose.position, deg: pose.deg, size: [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]] };
}
