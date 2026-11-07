// 3D モデルと点群の干渉チェックの判定の純関数(詳細設計 §61.2〜§61.4)。three も Angular も知らない。
// 移植元は mmview2 の carryin-route/point-cloud-collision/point-judge.ts(createPointJudge・reservoirPush)と
// point-cloud-collision.service.ts(applyMarginToLocalBox)。既定値は DEFAULT_GROUND_MARGIN_METERS・DEFAULT_MODEL_COLLISION_SETTINGS・COLLISION_CHECK_CONFIG の写し。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { NodeFilter } from '../volume/full-res-reader.ts';

/** 判定の条件(mmview2 の設定 6 項目 `ModelCollisionSettings` の写しと、melco-collision の KS-P01 の方式。セッションの間だけ持つ)。 */
export interface CollisionConditions {
  /** 方式(melco-collision の KS-P01 `meshMode`): false = 簡易(外接ボックス)、true = 高精度(メッシュ形状)。 */
  readonly meshMode: boolean;
  /** 接地面マージン(m、0 以上)。底面からこの高さ以内の点を数えない。 */
  readonly groundMargin: number;
  /** 球半径(m、0 より大きい)。干渉した点を描く大きさ(判定には効かない)。 */
  readonly sphereRadius: number;
  /** BBox マージン(m、有限。負で縮める)。高精度では表面マージン(0 以下なら 0.005 m。詳細設計 §61.12)。 */
  readonly boxMargin: number;
  /** 底面をマージンから除外。 */
  readonly excludeBottom: boolean;
  /** マージンプレビュー(マージンの前後の箱と接地面のガイドを描く)。 */
  readonly previewEnabled: boolean;
  /** 干渉球を点滅表示。 */
  readonly flashing: boolean;
}

/** 既定の条件(mmview2 `DEFAULT_MODEL_COLLISION_SETTINGS`: groundMargin 0.05・sphereRadius 0.02・bboxMargin 0・excludeBottom false・previewEnabled false・flashing true。方式は melco-collision の既定の簡易)。 */
export const DEFAULT_COLLISION_CONDITIONS: CollisionConditions = Object.freeze({ meshMode: false, groundMargin: 0.05, sphereRadius: 0.02, boxMargin: 0, excludeBottom: false, previewEnabled: false, flashing: true });

/** 球半径の欄の範囲(mmview2 の input の min・max・step)。 */
export const SPHERE_RADIUS_RANGE = Object.freeze({ min: 0.005, max: 0.1, step: 0.005 });

/** 描く干渉した点の上限(2026-11-06 の前提。mmview2 の maxPointsPerRequest 600 は写さない)。 */
export const COLLISION_DRAW_MAX = 200_000;

/** 判定だけの読み込み途中の予算(体積の VOLUME_IN_FLIGHT_BYTES と同じ)。 */
export const COLLISION_BUDGET_BYTES = 256 * 1024 * 1024;

/** 地面の余裕の受け方(mmview2 setGroundMargin): 有限で 0 以上。 */
export function parseGroundMargin(raw: string): number | null {
  const v = Number.parseFloat(raw);
  if (!Number.isFinite(v) || v < 0) return null;
  return v === 0 ? 0 : v;
}

/** 箱の余裕の受け方(mmview2 setBboxMargin): 有限なら負も受ける。 */
export function parseBoxMargin(raw: string): number | null {
  const v = Number.parseFloat(raw);
  return Number.isFinite(v) ? v : null;
}

/** 球半径の受け方(mmview2 setSphereRadius): 有限で 0 より大きい。 */
export function parseSphereRadius(raw: string): number | null {
  const v = Number.parseFloat(raw);
  return Number.isFinite(v) && v > 0 ? v : null;
}

const copyBox = (b: Box3): { min: [number, number, number]; max: [number, number, number] } => ({ min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]] });

/** 箱の余裕(mmview2 applyMarginToLocalBox の写し)。x・y の両側と z の上、底面を除かなければ z の下にも足す。反転した軸は中点へ潰す。 */
export function applyBoxMargin(box: Box3, margin: number, excludeBottom: boolean): Box3 {
  const out = copyBox(box);
  if (!Number.isFinite(margin) || margin === 0) return out;
  out.min[0] -= margin;
  out.max[0] += margin;
  out.min[1] -= margin;
  out.max[1] += margin;
  out.max[2] += margin;
  if (!excludeBottom) out.min[2] -= margin;
  for (let a = 0; a < 3; a++) {
    if (out.min[a]! > out.max[a]!) {
      const mid = (out.min[a]! + out.max[a]!) / 2;
      out.min[a] = mid;
      out.max[a] = mid;
    }
  }
  return out;
}

/** 局所の箱に尺度を成分ごとに掛ける(負の尺度は最小と最大を入れ替える)。 */
export function scaledBox(local: Box3, scale: Vec3): Box3 {
  const out = copyBox(local);
  for (let a = 0; a < 3; a++) {
    const p = local.min[a]! * scale[a]!;
    const q = local.max[a]! * scale[a]!;
    out.min[a] = Math.min(p, q);
    out.max[a] = Math.max(p, q);
  }
  return out;
}

/** 単位化したクォータニオン(x, y, z, w)の回転行列(行優先 9 項)。長さ 0 なら単位行列。 */
export function quaternionMatrix(q: readonly [number, number, number, number]): number[] {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(len > 0) || !Number.isFinite(len)) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const x = q[0] / len;
  const y = q[1] / len;
  const z = q[2] / len;
  const w = q[3] / len;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

/** モデルの外側の変形(記録の位置・姿勢・尺度)。 */
export interface CollisionPose {
  readonly position: Vec3;
  readonly quaternion: readonly [number, number, number, number];
  readonly scale: Vec3;
}

/** 判定の箱。J の点 = Rᵀ (サイト − origin)。 */
export interface JudgeBox {
  readonly origin: Vec3;
  /** 3×3 の行優先。サイト − origin = R · J。 */
  readonly rotation: readonly number[];
  /** J の箱(余裕を当てた後)。 */
  readonly box: Box3;
  /** J の z がこれ以下の点を除く(底面 + 地面の余裕)。 */
  readonly groundTop: number;
}

const finiteBox = (b: Box3): boolean => [...b.min, ...b.max].every(Number.isFinite) && b.min.every((v, a) => v <= b.max[a]!);

/** 判定の箱(詳細設計 §61.3)。局所の箱が無い・空・非有限なら null。 */
export function judgeBox(local: Box3 | null, pose: CollisionPose, cond: CollisionConditions): JudgeBox | null {
  if (local === null || !finiteBox(local)) return null;
  const box = applyBoxMargin(scaledBox(local, pose.scale), cond.boxMargin, cond.excludeBottom);
  return { origin: [pose.position[0], pose.position[1], pose.position[2]], rotation: quaternionMatrix(pose.quaternion), box, groundTop: box.min[2] + cond.groundMargin };
}

/** マージンプレビューの箱(mmview2 `buildPreviewBoxes` の写し。J の座標。詳細設計 §61.3)。 */
export interface CollisionPreview {
  readonly origin: Vec3;
  readonly quaternion: readonly [number, number, number, number];
  /** マージンを当てる前の箱(尺度を掛けた局所の箱)。マージンが 0 なら描かない。 */
  readonly before: Box3 | null;
  /** マージンを当てた後の箱。マージンが 0 なら描かない。 */
  readonly after: Box3 | null;
  /** 接地面のガイド(before の底面 + 接地面マージンの高さに描く四角)。接地面マージンが 0 なら描かない。 */
  readonly ground: { readonly box: Box3; readonly z: number } | null;
}

/** マージンプレビューの箱を求める。局所の箱が無い・空・非有限なら null。 */
export function previewBoxes(local: Box3 | null, pose: CollisionPose, cond: CollisionConditions): CollisionPreview | null {
  if (local === null || !finiteBox(local)) return null;
  const before = scaledBox(local, pose.scale);
  const withMargin = Number.isFinite(cond.boxMargin) && cond.boxMargin !== 0;
  return {
    origin: [pose.position[0], pose.position[1], pose.position[2]],
    quaternion: [pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]],
    before: withMargin ? before : null,
    after: withMargin ? applyBoxMargin(before, cond.boxMargin, cond.excludeBottom) : null,
    ground: cond.groundMargin > 0 ? { box: before, z: before.min[2] + cond.groundMargin } : null,
  };
}

/** J の箱の 3 辺の長さ。 */
export const boxSize = (judge: JudgeBox): Vec3 => [judge.box.max[0] - judge.box.min[0], judge.box.max[1] - judge.box.min[1], judge.box.max[2] - judge.box.min[2]];

/** J の点をサイトへ。 */
function toSite(judge: JudgeBox, j: Vec3): Vec3 {
  const r = judge.rotation;
  return [
    judge.origin[0] + r[0]! * j[0] + r[1]! * j[1] + r[2]! * j[2],
    judge.origin[1] + r[3]! * j[0] + r[4]! * j[1] + r[5]! * j[2],
    judge.origin[2] + r[6]! * j[0] + r[7]! * j[1] + r[8]! * j[2],
  ];
}

/** サイトの点を J へ。 */
function toJudge(judge: JudgeBox, p: Vec3): Vec3 {
  const r = judge.rotation;
  const d = [p[0] - judge.origin[0], p[1] - judge.origin[1], p[2] - judge.origin[2]];
  return [r[0]! * d[0]! + r[3]! * d[1]! + r[6]! * d[2]!, r[1]! * d[0]! + r[4]! * d[1]! + r[7]! * d[2]!, r[2]! * d[0]! + r[5]! * d[1]! + r[8]! * d[2]!];
}

const corners = (b: Box3): Vec3[] => Array.from({ length: 8 }, (_, c) => [c & 4 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 1 ? b.max[2] : b.min[2]] as Vec3);

/** J の箱の 8 隅のサイト座標。 */
export const judgeCorners = (judge: JudgeBox): Vec3[] => corners(judge.box).map((c) => toSite(judge, c));

/**
 * ノードの交わり(詳細設計 §61.4)。ノードのサイトの外接箱と判定の箱が、どちらかの箱の面の向き(6 軸)で分かれていなければ 1。
 * 交わる側へ寄った判定で、点は 1 点ずつ判定し直す。
 */
export function boxFilter(judge: JudgeBox): NodeFilter {
  const wc = judgeCorners(judge);
  const wmin = [0, 1, 2].map((a) => Math.min(...wc.map((c) => c[a]!)));
  const wmax = [0, 1, 2].map((a) => Math.max(...wc.map((c) => c[a]!)));
  return (node) => {
    for (let a = 0; a < 3; a++) if (node.max[a]! < wmin[a]! || node.min[a]! > wmax[a]!) return null;
    const jc = corners(node).map((c) => toJudge(judge, c));
    for (let a = 0; a < 3; a++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const c of jc) {
        lo = Math.min(lo, c[a]!);
        hi = Math.max(hi, c[a]!);
      }
      if (hi < judge.box.min[a]! || lo > judge.box.max[a]!) return null;
    }
    return 1;
  };
}

/** ノードの相対の位置 l → J の 3×4 の行列(行優先 12 項)。Rᵀ · (S · (nodeMin + l) − t) を倍精度で合わせる。 */
export function nodeToJudge(judge: JudgeBox, matrix: AffineMatrix12, nodeMin: Vec3): number[] {
  const r = judge.rotation;
  const s = matrix;
  // サイト = A · l + b(A は S の 3×3、b = S · nodeMin + S の平行移動)
  const b = [0, 1, 2].map((i) => s[i * 4]! * nodeMin[0] + s[i * 4 + 1]! * nodeMin[1] + s[i * 4 + 2]! * nodeMin[2] + s[i * 4 + 3]! - judge.origin[i]!);
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    // J の i 行 = Rᵀ の i 行 = R の i 列
    const ri = [r[i]!, r[3 + i]!, r[6 + i]!];
    for (let k = 0; k < 3; k++) out.push(ri[0]! * s[k]! + ri[1]! * s[4 + k]! + ri[2]! * s[8 + k]!);
    out.push(ri[0]! * b[0]! + ri[1]! * b[1]! + ri[2]! * b[2]!);
  }
  return out;
}

/** 干渉した点の保持(mmview2 reservoirPush の写し。上限 max を一様に抽出する)。 */
export class HitSampler {
  readonly #max: number;
  readonly #random: () => number;
  readonly #store: Float32Array;
  #count = 0;

  constructor(max: number, random: () => number = Math.random) {
    this.#max = Math.max(0, Math.floor(max));
    this.#random = random;
    this.#store = new Float32Array(this.#max * 3);
  }

  get count(): number {
    return this.#count;
  }

  get sampled(): boolean {
    return this.#count > this.#max;
  }

  push(x: number, y: number, z: number): void {
    this.#count++;
    let slot: number;
    if (this.#count <= this.#max) slot = this.#count - 1;
    else {
      slot = Math.floor(this.#random() * this.#count);
      if (slot >= this.#max) return;
    }
    this.#store[slot * 3] = x;
    this.#store[slot * 3 + 1] = y;
    this.#store[slot * 3 + 2] = z;
  }

  /** 保持した分の写し(長さ 3 × min(count, max))。 */
  positions(): Float32Array {
    return this.#store.slice(0, Math.min(this.#count, this.#max) * 3);
  }
}

/**
 * ノードの点の判定(mmview2 createPointJudge と同じ順: 内包 → 地面の余裕 → 保持)。
 * 箱の中(境を含む)で J の z が groundTop より上の点を干渉とし、R · J(origin からの相対のサイト座標)を保持へ渡す。干渉した点の数を返す。
 */
export function judgePoints(positions: Float32Array, m: readonly number[], judge: JudgeBox, sampler: HitSampler): number {
  const { min, max } = judge.box;
  const r = judge.rotation;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11] = m as [number, number, number, number, number, number, number, number, number, number, number, number];
  const ground = judge.groundTop;
  let hits = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const lx = positions[i]!;
    const ly = positions[i + 1]!;
    const lz = positions[i + 2]!;
    const jx = m0 * lx + m1 * ly + m2 * lz + m3;
    if (jx < min[0] || jx > max[0]) continue;
    const jy = m4 * lx + m5 * ly + m6 * lz + m7;
    if (jy < min[1] || jy > max[1]) continue;
    const jz = m8 * lx + m9 * ly + m10 * lz + m11;
    if (jz < min[2] || jz > max[2]) continue;
    if (jz <= ground) continue;
    hits++;
    sampler.push(r[0]! * jx + r[1]! * jy + r[2]! * jz, r[3]! * jx + r[4]! * jy + r[5]! * jz, r[6]! * jx + r[7]! * jy + r[8]! * jz);
  }
  return hits;
}
