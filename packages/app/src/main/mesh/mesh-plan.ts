// メッシュ化の準備の純関数(詳細設計 §17.4.1・§17.9、機能設計 §16.5.1)。使うパノラマの選び、段階の予定、深さの自動、
// 代表の点・一時ディスク・PC のメモリの見積もり、推論の部品へ渡す条件、面張りの前提の確かめ checkBuildInputs。
import { cpus } from 'node:os';
import type { AiMeshStatus, MeshConditions, MeshMaskPlan, MeshPanoramaRef, MeshPlanItem, MeshStage } from '../../shared/mesh-api.ts';
import { MESH_LIMITS, MESH_STAGES } from '../../shared/mesh-api.ts';
import { type MeshBoxL, type MeshFrame, autoDepth, containsLocal, longestSide, siteToLocal } from '../../shared/mesh-box.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { type Result, err, ok } from '../../shared/result.ts';

/** 乱数の種(§17.9)。 */
export const MESH_SEED = 0;

/** 一時ディスクの見積もり(機能設計 §16.5.1)。 */
export const MESH_DISK = {
  /** パノラマ 1 枚あたり(格子と写真の色)。 */
  perPanoramaBytes: 40 * 1024 * 1024,
  /** 代表の点 1 つあたり(2 回分 × 16 バイト)。 */
  perRepresentativeBytes: 2 * 16,
  /** 途中のメッシュ(代表の点 1 つあたり。頂点 1 つ・面 2 つ・印と距離の仮置き)。 */
  meshPerRepresentativeBytes: 64,
  totalBytes: 10 * 1024 * 1024 * 1024,
  marginBytes: 2 * 1024 * 1024 * 1024,
} as const;

/** PC のメモリの係数(仮置き。機能設計 §16.11 の測定で決め直す)。 */
export const MESH_MEMORY = {
  /** 代表の点 1 つあたりのバイト数。 */
  perRepresentativeBytes: 400,
  /** Poisson 法の 8 分木の 4^深さ あたりのバイト数。 */
  perDepthCellBytes: 48,
} as const;

/** 使うパノラマの元(AiService.siteImages の控えの 1 行)。 */
export interface PlanImage {
  readonly imageId: number;
  readonly datasetId: number;
  readonly position: Vec3;
  readonly hidden: boolean;
}

/**
 * 使うパノラマ: 控えたデータセットに属し、非表示でなく、撮影位置が広げた範囲(フレーム L、境を含む)の中にあるもの。
 * 箱の中心(フレームの原点)からの距離で近い順に 200 枚まで。1 枚も無ければ noPanoramas。
 */
export function selectPanoramas(images: Iterable<PlanImage>, datasets: ReadonlySet<number>, frame: MeshFrame, range: MeshBoxL): Result<MeshPanoramaRef[]> {
  const out: { ref: MeshPanoramaRef; d: number; order: number }[] = [];
  let order = 0;
  for (const i of images) {
    if (i.hidden || !datasets.has(i.datasetId)) continue;
    const l = siteToLocal(frame, i.position);
    if (!containsLocal(range, l)) continue;
    out.push({ ref: { imageId: i.imageId, datasetId: i.datasetId, position: [i.position[0], i.position[1], i.position[2]] }, d: Math.hypot(l[0], l[1], l[2]), order: order++ });
  }
  if (out.length === 0) return err('mesh', { reason: 'noPanoramas' });
  out.sort((a, b) => a.d - b.d || a.order - b.order);
  return ok(out.slice(0, MESH_LIMITS.panoramasMax).map((o) => o.ref));
}

/** 段階の予定(機能設計 §16.4.1)。1〜4・6・7 は飛ばさない。5 は穴の補完、8 は指摘の判定で決める。 */
export function planStages(judge: AiMeshStatus, conditions: Pick<MeshConditions, 'holeFill'>): { plan: MeshPlanItem[]; mask: MeshMaskPlan } {
  const item = (stage: MeshStage): MeshPlanItem => {
    if (stage === 'holes') {
      if (!judge.holes.usable && judge.holes.reason !== 'conditionOff') return { stage, state: 'skip', reason: judge.holes.reason ?? 'noGpu' };
      return conditions.holeFill && judge.holes.usable ? { stage, state: 'run' } : { stage, state: 'skip', reason: 'conditionOff' };
    }
    if (stage === 'pointing') return judge.pointing.usable ? { stage, state: 'run' } : { stage, state: 'skip', reason: judge.pointing.reason ?? 'noSentenceTier' };
    return { stage, state: 'run' };
  };
  const mask: MeshMaskPlan = judge.mask.usable ? { state: 'run' } : { state: 'skip', reason: judge.mask.reason ?? 'noSam' };
  return { plan: MESH_STAGES.map(item), mask };
}

/** 深さ: 条件が自動なら広げた範囲の最も長い辺から決める。 */
export function resolveDepth(conditions: Pick<MeshConditions, 'depth' | 'voxelSize'>, range: MeshBoxL): { readonly value: number; readonly auto: boolean } {
  return conditions.depth === 'auto' ? { value: autoDepth(longestSide(range), conditions.voxelSize), auto: true } : { value: conditions.depth, auto: false };
}

/** 範囲の表面積(m²)。 */
const surfaceArea = (b: MeshBoxL): number => {
  const [x, y, z] = [2 * b.half[0], 2 * b.half[1], 2 * b.half[2]];
  return 2 * (x * y + y * z + z * x);
};

/** 代表の点の見積もり: min(見積もり, 範囲の表面積 × 3 ÷ v²)。 */
export function estimateRepresentatives(estimate: number, range: MeshBoxL, voxelSize: number): number {
  return Math.min(estimate, Math.floor((surfaceArea(range) * 3) / (voxelSize * voxelSize)));
}

/** 一時ディスクの見積もり(バイト)。 */
export function estimateDiskBytes(panoramas: number, representatives: number): number {
  return panoramas * MESH_DISK.perPanoramaBytes + representatives * (MESH_DISK.perRepresentativeBytes + MESH_DISK.meshPerRepresentativeBytes);
}

/** 見積もりが 10 GiB を超えるか、空きが見積もり + 2 GiB に満たなければ disk(要る量を添える)。 */
export function checkDisk(need: number, free: number): Result<void> {
  const required = need + MESH_DISK.marginBytes;
  if (need > MESH_DISK.totalBytes || free < required) return err('mesh', { reason: 'disk', detail: required });
  return ok(undefined);
}

/** PC のメモリの見積もり: 係数 × 代表の点 + 係数 × 4^深さ。 */
export function estimateMemoryBytes(representatives: number, depth: number): number {
  return MESH_MEMORY.perRepresentativeBytes * representatives + MESH_MEMORY.perDepthCellBytes * 4 ** depth;
}

/** 空きが見積もりに満たなければ memory(要る量を添える)。 */
export function checkMemory(need: number, free: number): Result<void> {
  return free < need ? err('mesh', { reason: 'memory', detail: need }) : ok(undefined);
}

/** 推論の部品へ渡す条件: 控えた条件にスレッドの数と乱数の種を足したもの(§17.2.2)。 */
export function inferenceConditions(conditions: MeshConditions, threads: number = cpus().length): MeshConditions & { readonly threads: number; readonly seed: number } {
  return { ...conditions, threads: Math.max(1, threads), seed: MESH_SEED };
}

/** 面張りの前のパノラマの状態(mesh-pano.ts の状態の要約)。 */
export interface BuildPanoState {
  readonly state: 'pending' | 'ready' | 'skipped';
  /** 奥行きの画素があるか(ready のとき)。 */
  readonly hasDepth?: boolean;
}

export interface BuildInputs {
  /** 届いた塊の数と点の数。 */
  readonly received: { readonly chunks: number; readonly points: number };
  /** mesh:build の引数。 */
  readonly request: { readonly chunks: number; readonly representatives: number; readonly boxPoints: number };
  readonly panoramas: readonly BuildPanoState[];
}

/**
 * 面張りの前提(§17.4.1)。塊と点の数が届いたものと一致し、すべてのパノラマが準備済みか飛ばした(外れれば inputIncomplete)、
 * 箱の中の点が 1,000 以上(tooFewPoints)、奥行きのあるパノラマが 1 枚以上(noDepth)。この順に見る。
 */
export function checkBuildInputs(input: BuildInputs): Result<void> {
  const { received, request } = input;
  if (received.chunks !== request.chunks || received.points !== request.representatives || input.panoramas.some((p) => p.state === 'pending')) return err('mesh', { reason: 'inputIncomplete' });
  if (request.boxPoints < MESH_LIMITS.boxPointsMin) return err('mesh', { reason: 'tooFewPoints' });
  if (!input.panoramas.some((p) => p.state === 'ready' && p.hasDepth === true)) return err('mesh', { reason: 'noDepth' });
  return ok(undefined);
}
