// 干渉チェックの高精度(メッシュ形状)の判定の純関数(詳細設計 §61.12)。three も Angular も知らない(メッシュの最近傍は口 MeshSurfacePort で受ける)。
// 移植元は origin/moha-devel-main の mmview2 `melco-shared/collision-math.ts`(meshSurfaceThreshold・MelcoHitThinner・isInGroundBand・worldMinZOf)と
// `melco-shared/collision-engine.service.ts`(judgeWorldPoint の高精度の段・判定の箱を表面の許容距離だけ広げる扱い)。
import type { Box3 } from '../../shared/node-box.ts';
import { quaternionMatrix, scaledBox, type CollisionConditions, type CollisionPose, type JudgeBox } from './collision-judge.ts';

/** 表面マージンが 0 以下のときの許容半径(m。melco `DEFAULT_MESH_SURFACE_TOLERANCE`。厳密な 0 ではどの点も当たらない)。 */
export const DEFAULT_MESH_SURFACE_TOLERANCE = 0.005;

/** 高精度の表面の許容距離(melco `meshSurfaceThreshold`: マージンが正ならそれ、そうでなければ既定)。 */
export function meshSurfaceThreshold(margin: number): number {
  return Number.isFinite(margin) && margin > 0 ? margin : DEFAULT_MESH_SURFACE_TOLERANCE;
}

/** モデルのメッシュの表面への問い合わせ(J の座標。尺度を当てた形の座標 = 外側の局所 × 尺度)。 */
export interface MeshSurfacePort {
  /** 点 (x, y, z) から表面までの距離が threshold 以内か。 */
  near(x: number, y: number, z: number, threshold: number): boolean;
}

/** 高精度の判定の箱(JudgeBox を満たすので、ノードの交わり boxFilter と nodeToJudge をそのまま使える)。 */
export interface MeshJudgeBox extends JudgeBox {
  readonly kind: 'mesh';
  /** 表面の許容距離(m)。 */
  readonly threshold: number;
  /** モデルの最下点の高さ(origin からの相対のサイトの z。尺度を当てた局所の箱の 8 隅をサイトへ移した最小。melco `worldMinZOf`)。 */
  readonly bottomZ: number;
  /** 接地面マージン(m)。0 より大きいときだけ最下点から ±この高さの水平な帯を外す(melco `isInGroundBand`)。 */
  readonly groundMargin: number;
  /** 底面を除外: 最下点より下の当たりを外す。 */
  readonly excludeBottom: boolean;
}

/** 高精度の判定の箱か。 */
export const isMeshJudge = (judge: JudgeBox): judge is MeshJudgeBox => (judge as Partial<MeshJudgeBox>).kind === 'mesh';

const finiteBox = (b: Box3): boolean => [...b.min, ...b.max].every(Number.isFinite) && b.min.every((v, a) => v <= b.max[a]!);

/**
 * 高精度の判定の箱(詳細設計 §61.12)。J の箱は尺度を当てた局所の箱を表面の許容距離だけ全方向へ広げたもの(読むノードと点の前段の絞り込み)。
 * 当たりは表面からの距離で決まるので、BBox マージンの箱は使わない。局所の箱が無い・空・非有限なら null。
 */
export function meshJudgeBox(local: Box3 | null, pose: CollisionPose, cond: CollisionConditions): MeshJudgeBox | null {
  if (local === null || !finiteBox(local)) return null;
  const threshold = meshSurfaceThreshold(cond.boxMargin);
  const b = scaledBox(local, pose.scale);
  const rotation = quaternionMatrix(pose.quaternion);
  let bottomZ = Infinity;
  for (let c = 0; c < 8; c++) {
    const x = c & 4 ? b.max[0] : b.min[0];
    const y = c & 2 ? b.max[1] : b.min[1];
    const z = c & 1 ? b.max[2] : b.min[2];
    bottomZ = Math.min(bottomZ, rotation[6]! * x + rotation[7]! * y + rotation[8]! * z);
  }
  const box: Box3 = { min: [b.min[0] - threshold, b.min[1] - threshold, b.min[2] - threshold], max: [b.max[0] + threshold, b.max[1] + threshold, b.max[2] + threshold] };
  return {
    kind: 'mesh',
    origin: [pose.position[0], pose.position[1], pose.position[2]],
    rotation,
    box,
    groundTop: -Infinity,
    threshold,
    bottomZ,
    groundMargin: cond.groundMargin,
    excludeBottom: cond.excludeBottom,
  };
}

/** 干渉した点の受け手(HitSampler と HitThinner が満たす)。 */
export interface HitSink {
  push(x: number, y: number, z: number): void;
  readonly count: number;
  readonly sampled: boolean;
  positions(): Float32Array;
}

/**
 * 当たりを集めながら間引く(melco `MelcoHitThinner` の写し)。同じ 2 cm の升目に落ちた点は 1 つだけ残し、数は間引く前に数える。
 * 残す点の上限は実行 1 回の合計で、超えたら sampled を立てる。升目は origin からの相対の座標で切る。
 */
export class HitThinner implements HitSink {
  static readonly VOXEL_M = 0.02;
  static readonly LIMIT = 200_000;

  readonly #limit: number;
  readonly #cells = new Set<string>();
  #store: number[] = [];
  #count = 0;
  #limitReached = false;

  constructor(limit = HitThinner.LIMIT) {
    this.#limit = Math.max(0, Math.floor(limit));
  }

  get count(): number {
    return this.#count;
  }

  /** 上限で残すのを打ち切った(melco E-KAN-028)。 */
  get sampled(): boolean {
    return this.#limitReached;
  }

  push(x: number, y: number, z: number): void {
    this.#count++;
    if (this.#store.length / 3 >= this.#limit) {
      this.#limitReached = true;
      return;
    }
    const v = HitThinner.VOXEL_M;
    const key = `${Math.round(x / v)},${Math.round(y / v)},${Math.round(z / v)}`;
    if (this.#cells.has(key)) return;
    this.#cells.add(key);
    this.#store.push(x, y, z);
  }

  positions(): Float32Array {
    return new Float32Array(this.#store);
  }
}

/**
 * ノードの点の高精度の判定(melco `judgeWorldPoint` の高精度の段)。positions の [from, to) の点(3 つずつ)を J へ移し、
 * J の箱の外 → 底面を除外なら最下点より下 → 接地面の帯 → 表面からの距離が許容距離より遠い、の順に外し、残った点を干渉とする。
 * 干渉した点は R · J(origin からの相対のサイト座標)で受け手へ渡す。干渉した点の数を返す。
 */
export function judgeMeshPoints(positions: Float32Array, m: readonly number[], judge: MeshJudgeBox, surface: MeshSurfacePort, sink: HitSink, from = 0, to = positions.length): number {
  const { min, max } = judge.box;
  const r = judge.rotation;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11] = m as [number, number, number, number, number, number, number, number, number, number, number, number];
  const { bottomZ, groundMargin, excludeBottom, threshold } = judge;
  const band = groundMargin > 0;
  let hits = 0;
  for (let i = from; i + 2 < to; i += 3) {
    const lx = positions[i]!;
    const ly = positions[i + 1]!;
    const lz = positions[i + 2]!;
    const jx = m0 * lx + m1 * ly + m2 * lz + m3;
    if (jx < min[0] || jx > max[0]) continue;
    const jy = m4 * lx + m5 * ly + m6 * lz + m7;
    if (jy < min[1] || jy > max[1]) continue;
    const jz = m8 * lx + m9 * ly + m10 * lz + m11;
    if (jz < min[2] || jz > max[2]) continue;
    const sz = r[6]! * jx + r[7]! * jy + r[8]! * jz;
    if (excludeBottom && sz < bottomZ) continue;
    if (band && sz - bottomZ >= -groundMargin && sz - bottomZ <= groundMargin) continue;
    if (!surface.near(jx, jy, jz, threshold)) continue;
    hits++;
    sink.push(r[0]! * jx + r[1]! * jy + r[2]! * jz, r[3]! * jx + r[4]! * jy + r[5]! * jz, sz);
  }
  return hits;
}
