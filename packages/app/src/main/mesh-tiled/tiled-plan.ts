// タイル化メッシュの計画の純関数(詳細設計 §19.4.2・§19.2.3・§19.9、機能設計 §18.2・§18.3.3・§18.3.4)。範囲の解決(箱の照合・階の区画)、
// 格子とタイルの数、範囲全体とタイルごとの使うパノラマ、飛ばす判定、N とスレッドの数、時間・ディスク・メモリの見積もり、拒否の理由、
// 再開とやり直しの組み立て直しを持つ。IO を持たない(外のものは引数の値と関数で受ける)。錠は見るだけで取らない。
import type { AiMeshStatus, MeshConditions, MeshMaskPlan, MeshPanoramaRef, MeshPlanItem, MeshRecordDataset } from '../../shared/mesh-api.ts';
import { MESH_LIMITS } from '../../shared/mesh-api.ts';
import type { MeshBoxL } from '../../shared/mesh-box.ts';
import type { CloudVersion, RunOwner } from '../../shared/ai-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { FloorView } from '../../shared/bridge-api.ts';
import type {
  MeshTiledConditions,
  MeshTiledPlanned,
  MeshTiledPlanRequest,
  MeshTiledPlanTile,
  TiledConcurrencyInfo,
  TiledDiskEstimate,
  TiledEstimate,
  TiledGridInfo,
  TiledManifest,
  TiledRange,
  TileEstimate,
} from '../../shared/mesh-tiled-api.ts';
import { TILED_LIMITS } from '../../shared/mesh-tiled-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { type Result, type ResultError, err, ok } from '../../shared/result.ts';
import { buildTileGrid, type GridTile, serpentineOrder, siteToTile, type TileBox, type TileFrame, TILE_RANGE_VERTICAL, tileName } from '../../shared/tile-grid.ts';
import { estimateDiskBytes, estimateMemoryBytes, estimateRepresentatives, type PlanImage, planStages, resolveDepth } from '../mesh/mesh-plan.ts';

const GIB = 1024 ** 3;

/** 計画の定数(§19.9)。 */
export const TILED_PLAN = {
  /** タイルの数の上限。 */
  tilesMax: TILED_LIMITS.tilesMax,
  /** 階の上端の床からの最小(m)。上端がこれより高くない階は選べない。 */
  floorMinHeight: 0.5,
  /** アプリと OS の分の PC のメモリ。 */
  reservedMemoryBytes: 4 * GIB,
  /** 1 タイルの結果の量・一時の上限・余裕。 */
  resultBytesPerTile: 150 * 1000 * 1000,
  tempMaxBytes: 10 * GIB,
  workMarginBytes: 2 * GIB,
  /** 計画の寿命。 */
  lifetimeMs: 10 * 60 * 1000,
  /** 箱の照合の許容。 */
  boxEps: 1e-9,
} as const;

/**
 * 時間の係数(仮置き。機能設計 §18.11 の測定で決め直す)。準備 = a·点 + b·パノラマ、面張り = c·代表の点 + d·4^深さ + e·パノラマ(秒)。
 */
export const TILED_TIME = {
  a: 1e-6,
  b: 2,
  c: 2e-5,
  d: 1e-6,
  e: 1,
} as const;

/** 計画のタイル(DTO の項目に、見積もりの中身を足したもの)。 */
export interface PlannedTile extends MeshTiledPlanTile {
  readonly depth: { readonly value: number; readonly auto: boolean };
  readonly representatives: number;
  /** 1 つの面張りの PC のメモリの見積もり。 */
  readonly memoryBytes: number;
  /** 一時ディスクの見積もり(§16.5.1)。 */
  readonly tempBytes: number;
  readonly prepSec: number;
  readonly buildSec: number;
}

/** main が控える計画(§19.2.3)。DTO は toPlannedDto で作る。 */
export interface TiledPlan {
  readonly planId: string;
  readonly createdAt: number;
  readonly range: TiledRange;
  readonly frame: TileFrame;
  readonly grid: TiledGridInfo;
  /** 蛇行の順。 */
  readonly tiles: readonly PlannedTile[];
  /** 流すタイルの名前(蛇行の順)。 */
  readonly runTiles: readonly string[];
  readonly panoramas: readonly MeshPanoramaRef[];
  readonly datasets: readonly MeshRecordDataset[];
  readonly conditions: MeshConditions;
  readonly tiled: MeshTiledConditions;
  readonly plan: readonly MeshPlanItem[];
  readonly mask: MeshMaskPlan;
  readonly concurrency: TiledConcurrencyInfo;
  readonly threads: number;
  readonly estimate: TiledEstimate;
}

/** 計画の拒否。disk のときはドライブごとの要る量と空きを添える。 */
export type TiledPlanResult = { readonly ok: true; readonly plan: TiledPlan } | { readonly ok: false; readonly error: ResultError; readonly disk?: readonly TiledDiskEstimate[] };

/** データセットの今の状態。 */
export interface PlanDataset {
  readonly id: number;
  readonly name: string;
  readonly streamable: boolean;
  /** 点群の版(分からなければ null)。 */
  readonly version: CloudVersion | null;
}

/** ドライブごとの空き。drive が同じなら同じドライブとして足して比べる。 */
export interface PlanDisk {
  readonly work: { readonly drive: string; readonly free: number };
  readonly temp: { readonly drive: string; readonly free: number };
}

/** 計画と組み立て直しが共有する PC の状態。 */
export interface PlanMachine {
  readonly cores: number;
  readonly freeMemory: number;
  readonly disk: PlanDisk;
  readonly now: number;
  readonly uuid: () => string;
}

/** mesh-tiled:plan の文脈(§19.4.2 の順で見る)。 */
export interface TiledPlanContext extends PlanMachine {
  /** 可否(mesh-judge.ts)。 */
  readonly judge: AiMeshStatus;
  /** 錠の今の持ち主(見るだけで取らない)。 */
  readonly lockOwner: RunOwner | null;
  /** 保存したクロップの箱。 */
  readonly savedCrop: CropBox | null;
  /** 階の列を読む(計画のときに 1 回。オフラインでは PIN の記録から読む)。 */
  readonly readFloors: () => Promise<Result<readonly FloorView[]>>;
  readonly datasets: readonly PlanDataset[];
  /** サイトのパノラマを読む(範囲の解決の後に 1 回)。 */
  readonly readImages: () => Promise<Result<Iterable<PlanImage>>>;
}

const meshErr = (reason: NonNullable<ResultError['reason']>, extra: { detail?: number; owner?: RunOwner } = {}): { ok: false; error: ResultError } => ({ ok: false, error: { kind: 'mesh', reason, ...extra } });

// ---- 範囲の解決 ----

const sameBox = (a: CropBox, b: CropBox): boolean => {
  const close = (x: number, y: number): boolean => Math.abs(x - y) <= TILED_PLAN.boxEps;
  return a.center.every((v, i) => close(v, b.center[i]!)) && a.size.every((v, i) => close(v, b.size[i]!)) && close(a.yaw, b.yaw);
};

/** 箱の範囲: c は箱の底面の中心、yaw は箱の角、W・D・H は箱の辺。保存したクロップの箱と食い違えば rangeMismatch(§17.4.1 と同じ)。 */
export function resolveBoxRange(box: CropBox, saved: CropBox | null): Result<TiledRange> {
  if (saved === null || !sameBox(saved, box)) return err('mesh', { reason: 'rangeMismatch' });
  return ok({ kind: 'box', center: [box.center[0], box.center[1], box.center[2] - box.size[2] / 2], yaw: box.yaw, size: [box.size[0], box.size[1], box.size[2]] });
}

/** 階の範囲: 区画の矩形と床から上端まで。c は底面の中心(z は床)、yaw は 0。階の無いサイトは noFloors、使えない階は floorUnusable。 */
export function resolveFloorRange(floors: readonly FloorView[], floorId: string): Result<TiledRange> {
  if (floors.length === 0) return err('mesh', { reason: 'noFloors' });
  const f = floors.find((x) => x.id !== null && x.id === floorId);
  if (f === undefined || f.region === null || f.top === null || !(f.top > f.floor + TILED_PLAN.floorMinHeight)) return err('mesh', { reason: 'floorUnusable' });
  const r = f.region;
  return ok({
    kind: 'floor',
    floorId,
    floorName: f.name,
    center: [(r.xMin + r.xMax) / 2, (r.yMin + r.yMax) / 2, f.floor],
    yaw: 0,
    size: [r.xMax - r.xMin, r.yMax - r.yMin, f.top - f.floor],
  });
}

// ---- 使うパノラマ ----

/** 範囲全体の使うパノラマの箱(R。範囲を水平に w、上下に 1 m 広げた箱)。 */
export function rangePanoramaBox(size: Vec3, overlap: number): TileBox {
  return { min: [-size[0] / 2 - overlap, -size[1] / 2 - overlap, -TILE_RANGE_VERTICAL], max: [size[0] / 2 + overlap, size[1] / 2 + overlap, size[2] + TILE_RANGE_VERTICAL] };
}

const inBox = (b: TileBox, p: Vec3): boolean => p[0] >= b.min[0] && p[0] <= b.max[0] && p[1] >= b.min[1] && p[1] <= b.max[1] && p[2] >= b.min[2] && p[2] <= b.max[2];

/** 範囲全体の使うパノラマ: 控えたデータセットに属し、非表示でなく、撮影位置が範囲全体の箱(境を含む)の中にあるもの。画像 ID の順。1 枚も無ければ noPanoramas。 */
export function selectRangePanoramas(images: Iterable<PlanImage>, datasets: ReadonlySet<number>, frame: TileFrame, size: Vec3, overlap: number): Result<MeshPanoramaRef[]> {
  const box = rangePanoramaBox(size, overlap);
  const out: MeshPanoramaRef[] = [];
  for (const i of images) {
    if (i.hidden || !datasets.has(i.datasetId) || !inBox(box, siteToTile(i.position, frame))) continue;
    out.push({ imageId: i.imageId, datasetId: i.datasetId, position: [i.position[0], i.position[1], i.position[2]] });
  }
  if (out.length === 0) return err('mesh', { reason: 'noPanoramas' });
  out.sort((a, b) => a.imageId - b.imageId);
  return ok(out);
}

/** タイルごとの使うパノラマ: 範囲全体の列から撮影位置が広げた範囲の中にあるものを、芯の中心に近い順に 200 枚まで(列の番号)。 */
export function selectTilePanoramas(panoramas: readonly MeshPanoramaRef[], frame: TileFrame, tile: Pick<GridTile, 'core' | 'range'>): number[] {
  const c: Vec3 = [(tile.core.min[0] + tile.core.max[0]) / 2, (tile.core.min[1] + tile.core.max[1]) / 2, (tile.core.min[2] + tile.core.max[2]) / 2];
  const hits: { index: number; d: number }[] = [];
  panoramas.forEach((p, index) => {
    const r = siteToTile(p.position, frame);
    if (inBox(tile.range, r)) hits.push({ index, d: Math.hypot(r[0] - c[0], r[1] - c[1], r[2] - c[2]) });
  });
  hits.sort((a, b) => a.d - b.d || a.index - b.index);
  return hits.slice(0, MESH_LIMITS.panoramasMax).map((h) => h.index);
}

// ---- 流すタイル・N・見積もり ----

/** 飛ばす判定の後に wait のタイルが 1 つも無ければ noTilesToRun(空の実行を始めないための守り)。流すタイルの名前を返す。 */
export function selectRunTiles(tiles: readonly Pick<MeshTiledPlanTile, 'name' | 'state'>[]): Result<string[]> {
  const run = tiles.filter((t) => t.state === 'wait').map((t) => t.name);
  return run.length === 0 ? err('mesh', { reason: 'noTilesToRun' }) : ok(run);
}

/**
 * N: 設定の値('auto' は ⌊論理コアの数 ÷ 2⌋、1 以上)を max(1, 論理コアの数 − 1) で抑え、⌊(空き − 4 GiB) ÷ M⌋ で抑える。0 なら memory(要る量 M + 4 GiB を添える)。
 * スレッドの数は max(1, ⌊論理コアの数 ÷ N⌋)。
 */
export function planConcurrency(setting: MeshTiledConditions['concurrency'], cores: number, freeMemory: number, memoryMax: number): Result<{ concurrency: TiledConcurrencyInfo; threads: number }> {
  const c = Math.max(1, Math.floor(cores));
  const wanted = setting === 'auto' ? Math.max(1, Math.floor(c / 2)) : setting;
  const coreCap = Math.max(1, c - 1);
  let n = Math.min(wanted, coreCap);
  let reduced: TiledConcurrencyInfo['reduced'] = n < wanted ? 'cores' : undefined;
  const memCap = memoryMax > 0 ? Math.floor((freeMemory - TILED_PLAN.reservedMemoryBytes) / memoryMax) : Infinity;
  if (memCap < 1) return err('mesh', { reason: 'memory', detail: memoryMax + TILED_PLAN.reservedMemoryBytes });
  if (memCap < n) {
    n = memCap;
    reduced = 'memory';
  }
  return ok({ concurrency: reduced === undefined ? { n } : { n, reduced }, threads: Math.max(1, Math.floor(c / n)) });
}

/** タイルの準備と面張りの時間の見積もり(秒)。 */
export function tileSeconds(points: number, panoramas: number, representatives: number, depth: number): { readonly prepSec: number; readonly buildSec: number } {
  return { prepSec: TILED_TIME.a * points + TILED_TIME.b * panoramas, buildSec: TILED_TIME.c * representatives + TILED_TIME.d * 4 ** depth + TILED_TIME.e * panoramas };
}

/** 時間の見積もり: max(Σ準備, Σ面張り ÷ N)。 */
export function planSeconds(tiles: readonly { readonly prepSec: number; readonly buildSec: number }[], n: number): number {
  let prep = 0;
  let build = 0;
  for (const t of tiles) {
    prep += t.prepSec;
    build += t.buildSec;
  }
  return Math.max(prep, build / Math.max(1, n));
}

/** 実行の間の残り: 済んだタイルの実際 ÷ 見積もりの比の中央値を、残りのタイルの見積もりに掛ける。比が無ければ 1。 */
export function remainingSeconds(remaining: readonly { readonly prepSec: number; readonly buildSec: number }[], ratios: readonly number[], n: number): number {
  const valid = ratios.filter((r) => Number.isFinite(r) && r > 0).sort((a, b) => a - b);
  let factor = 1;
  if (valid.length > 0) {
    const m = Math.floor(valid.length / 2);
    factor = valid.length % 2 === 1 ? valid[m]! : (valid[m - 1]! + valid[m]!) / 2;
  }
  return factor * planSeconds(remaining, n);
}

/**
 * ディスク: 途中の結果の置き場のドライブに 150 MB × 流すタイルの数 + 2 GiB、推論の部品の一時のドライブに (N + 1) × min(1 タイルの一時の最大, 10 GiB)。
 * 同じドライブなら足して比べる。足りないドライブがあれば disk(要る量を添え、ドライブごとの要る量と空きを返す)。
 */
export function planDisk(runTiles: number, n: number, tempMax: number, disk: PlanDisk): { readonly ok: boolean; readonly disk: TiledDiskEstimate[]; readonly need: number } {
  const work = TILED_PLAN.resultBytesPerTile * runTiles + TILED_PLAN.workMarginBytes;
  const temp = (n + 1) * Math.min(tempMax, TILED_PLAN.tempMaxBytes);
  const rows: TiledDiskEstimate[] =
    disk.work.drive === disk.temp.drive
      ? [{ role: 'both', need: work + temp, free: disk.work.free }]
      : [
          { role: 'work', need: work, free: disk.work.free },
          { role: 'temp', need: temp, free: disk.temp.free },
        ];
  const short = rows.find((r) => r.free < r.need);
  return { ok: short === undefined, disk: rows, need: short?.need ?? 0 };
}

/** タイルの広げた範囲を mesh-plan.ts の箱の形(中心と半分の辺)にしたもの。 */
const rangeBoxL = (r: TileBox): MeshBoxL => ({
  center: [(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2, (r.min[2] + r.max[2]) / 2],
  half: [(r.max[0] - r.min[0]) / 2, (r.max[1] - r.min[1]) / 2, (r.max[2] - r.min[2]) / 2],
});

/** 1 タイルの見積もり(深さ・代表の点・メモリ・一時ディスク・時間)。 */
function tileFigures(range: TileBox, estimate: TileEstimate, panoramas: number, conditions: MeshConditions): Omit<PlannedTile, keyof MeshTiledPlanTile> {
  const box = rangeBoxL(range);
  const depth = resolveDepth(conditions, box);
  const representatives = estimateRepresentatives(estimate.range, box, conditions.voxelSize);
  return {
    depth,
    representatives,
    memoryBytes: estimateMemoryBytes(representatives, depth.value),
    tempBytes: estimateDiskBytes(panoramas, representatives),
    ...tileSeconds(estimate.range, panoramas, representatives, depth.value),
  };
}

interface Assemble {
  readonly range: TiledRange;
  readonly tiled: MeshTiledConditions;
  readonly conditions: MeshConditions;
  readonly panoramas: readonly MeshPanoramaRef[];
  readonly datasets: readonly MeshRecordDataset[];
  readonly plan: readonly MeshPlanItem[];
  readonly mask: MeshMaskPlan;
  /** 格子の行優先の番号とタイルの見積もり。 */
  readonly estimates: (i: number, tile: GridTile) => TileEstimate;
  /** タイルの計画の状態(既定は使うパノラマの有無で決める)。 */
  readonly state: (tile: GridTile, panoramas: readonly number[]) => Pick<MeshTiledPlanTile, 'state' | 'reason'>;
  /** 流すタイル(既定は wait の全部)。 */
  readonly run?: (tiles: readonly PlannedTile[]) => Result<string[]>;
  /** N の設定と固めたスレッドの数(組み立て直し)。 */
  readonly concurrency: MeshTiledConditions['concurrency'];
  readonly threads?: number;
}

/** 格子・タイル・N・見積もり・ディスクを組み立てる(計画と組み立て直しが共有)。 */
function assemble(a: Assemble, m: PlanMachine): TiledPlanResult {
  const grid = buildTileGrid(a.range.size, a.tiled.tileSize, a.tiled.overlap);
  const frame: TileFrame = { center: a.range.center, yaw: a.range.yaw };
  const byName = new Map(grid.tiles.map((t, i) => [t.name, { t, i }]));
  const tiles: PlannedTile[] = serpentineOrder(grid.cols, grid.rows).map(({ col, row }) => {
    const { t, i } = byName.get(tileName(col, row))!;
    const panoramas = selectTilePanoramas(a.panoramas, frame, t);
    const estimate = a.estimates(i, t);
    const st = a.state(t, panoramas);
    const few = st.state === 'wait' && estimate.core < MESH_LIMITS.boxPointsMin;
    return {
      name: t.name,
      col,
      row,
      core: t.core,
      range: t.range,
      ...st,
      ...(few ? { fewPoints: true } : {}),
      estimate,
      panoramas,
      ...tileFigures(t.range, estimate, panoramas.length, a.conditions),
    };
  });
  const run = (a.run ?? selectRunTiles)(tiles);
  if (!run.ok) return { ok: false, error: run.error };
  const runSet = new Set(run.value);
  const running = tiles.filter((t) => runSet.has(t.name));
  const memoryMax = Math.max(0, ...running.map((t) => t.memoryBytes));
  const cc = planConcurrency(a.concurrency, m.cores, m.freeMemory, memoryMax);
  if (!cc.ok) return { ok: false, error: cc.error };
  const n = cc.value.concurrency.n;
  const threads = a.threads ?? cc.value.threads;
  const disk = planDisk(running.length, n, Math.max(0, ...running.map((t) => t.tempBytes)), m.disk);
  if (!disk.ok) return { ...meshErr('disk', { detail: disk.need }), disk: disk.disk };
  return {
    ok: true,
    plan: {
      planId: m.uuid(),
      createdAt: m.now,
      range: a.range,
      frame,
      grid: { tileSize: a.tiled.tileSize, overlap: a.tiled.overlap, threshold: a.tiled.threshold, cols: grid.cols, rows: grid.rows },
      tiles,
      runTiles: run.value,
      panoramas: a.panoramas,
      datasets: a.datasets,
      conditions: a.conditions,
      tiled: a.tiled,
      plan: a.plan,
      mask: a.mask,
      concurrency: cc.value.concurrency,
      threads,
      estimate: { seconds: planSeconds(running, n), disk: disk.disk, memoryMax },
    },
  };
}

// ---- mesh-tiled:plan ----

/**
 * mesh-tiled:plan の順(§19.4.2): 可否 → 錠が空いているか(取らない)→ 範囲の解決 → 閾値 → 格子とタイルの数 → データセット → 範囲全体の使うパノラマ →
 * タイルごとの使うパノラマと飛ばす判定 → 段階の予定 → N とスレッドの数 → ディスク。拒否のときは計画を返さない(控えない)。
 */
export async function planTiled(req: MeshTiledPlanRequest, ctx: TiledPlanContext): Promise<TiledPlanResult> {
  if (!ctx.judge.meshing.usable) return meshErr(ctx.judge.meshing.reason ?? 'meshUnsupported');
  if (ctx.lockOwner !== null) return meshErr('busy', { owner: ctx.lockOwner });
  let range: Result<TiledRange>;
  if (req.range.kind === 'box') {
    range = resolveBoxRange(req.range.box, ctx.savedCrop);
  } else {
    const floors = await ctx.readFloors();
    range = floors.ok ? resolveFloorRange(floors.value, req.range.floorId) : floors;
  }
  if (!range.ok) return { ok: false, error: range.error };
  const { size } = range.value;
  const t = req.tiled;
  if (size[0] <= t.threshold && size[1] <= t.threshold) return meshErr('belowThreshold');
  const cols = Math.max(1, Math.ceil(size[0] / t.tileSize));
  const rows = Math.max(1, Math.ceil(size[1] / t.tileSize));
  if (cols * rows > TILED_PLAN.tilesMax) return meshErr('tooManyTiles', { detail: cols * rows });
  if (req.estimates.length !== cols * rows) return { ok: false, error: { kind: 'invalidArgument' } };
  const byId = new Map(ctx.datasets.map((d) => [d.id, d]));
  if (!req.datasets.every((id) => byId.get(id)?.streamable === true)) return meshErr('datasetNotReady');
  const images = await ctx.readImages();
  if (!images.ok) return { ok: false, error: images.error };
  const frame: TileFrame = { center: range.value.center, yaw: range.value.yaw };
  const panoramas = selectRangePanoramas(images.value, new Set(req.datasets), frame, size, t.overlap);
  if (!panoramas.ok) return { ok: false, error: panoramas.error };
  const { plan, mask } = planStages(ctx.judge, req.conditions);
  return assemble(
    {
      range: range.value,
      tiled: t,
      conditions: req.conditions,
      panoramas: panoramas.value,
      datasets: req.datasets.map((id) => ({ id, name: byId.get(id)!.name, version: byId.get(id)!.version })),
      plan,
      mask,
      estimates: (i) => req.estimates[i]!,
      state: (_, p) => (p.length === 0 ? { state: 'skipped', reason: 'noPanoramas' } : { state: 'wait' }),
      concurrency: t.concurrency,
    },
    ctx,
  );
}

/** 計画を mesh-tiled:plan の戻りの形にする(見積もりの中身を除く)。 */
export function toPlannedDto(p: TiledPlan): MeshTiledPlanned {
  return {
    planId: p.planId,
    range: p.range,
    grid: p.grid,
    tiles: p.tiles.map((t) => ({
      name: t.name,
      col: t.col,
      row: t.row,
      core: t.core,
      range: t.range,
      state: t.state,
      ...(t.reason === undefined ? {} : { reason: t.reason }),
      ...(t.fewPoints === true ? { fewPoints: true } : {}),
      estimate: t.estimate,
      panoramas: t.panoramas,
    })),
    panoramas: p.panoramas,
    plan: p.plan,
    mask: p.mask,
    concurrency: p.concurrency,
    threads: p.threads,
    estimate: p.estimate,
  };
}

/** 計画が寿命(10 分)を過ぎたか。 */
export const planExpired = (p: Pick<TiledPlan, 'createdAt'>, now: number): boolean => now - p.createdAt >= TILED_PLAN.lifetimeMs;

// ---- 再開とやり直しの組み立て直し ----

/** 組み立て直しの文脈。 */
export interface ReplanContext extends PlanMachine {
  /** 可否(推論の部品が使えるか)。 */
  readonly judge: AiMeshStatus;
  /** データセットの今の状態(無いデータセットは列に無い)。 */
  readonly datasets: readonly PlanDataset[];
}

export interface ReplanOptions {
  /** やり直しで選んだタイル(省けば再開: failed と wait を流す)。 */
  readonly tiles?: readonly string[];
  /** やり直しの §16.6 の条件(今の値)。省けば目録の値。 */
  readonly conditions?: MeshConditions;
}

const sameVersion = (a: CloudVersion, b: CloudVersion): boolean => a.metadataSha256 === b.metadataSha256 && a.hierarchySha256 === b.hierarchySha256 && a.octreeLength === b.octreeLength;

/**
 * 目録から計画を組み立て直す(§19.4.2 の最後の項目)。データセット(datasetMissing)・点群の版(cloudVersion)・推論の部品(inferenceUnavailable)・メモリ・ディスクだけを確かめ、
 * 格子と使うパノラマは目録の値を使い、スレッドの数は目録の値のまま。流すタイルが無ければ noTilesToRun。
 * 再開は failed と wait、やり直しは選んだタイルを流す。流さないタイルは計画の状態を skipped にする(目録の状態は変えない)。
 */
export function replanTiled(manifest: TiledManifest, ctx: ReplanContext, opts: ReplanOptions = {}): TiledPlanResult {
  const now = new Map(ctx.datasets.map((d) => [d.id, d]));
  for (const d of manifest.datasets) {
    const cur = now.get(d.id);
    if (cur === undefined) return meshErr('datasetMissing');
    if (d.version !== null && (cur.version === null || !sameVersion(d.version, cur.version))) return meshErr('cloudVersion');
  }
  if (!ctx.judge.meshing.usable) return meshErr('inferenceUnavailable');
  const { plan: stagePlan, mask, concurrency, threads, ...conds } = manifest.conditions;
  const conditions: MeshConditions = opts.conditions ?? conds;
  const selected = opts.tiles === undefined ? null : new Set(opts.tiles);
  const stateOf = new Map(manifest.tiles.map((t) => [t.name, t]));
  const runs = (name: string): boolean => {
    // 目録は parseTiledManifest で格子の全部の名前を持つ。
    const t = stateOf.get(name)!;
    return selected === null ? t.state === 'failed' || t.state === 'wait' : selected.has(name);
  };
  return assemble(
    {
      range: manifest.range,
      tiled: { threshold: manifest.grid.threshold, tileSize: manifest.grid.tileSize, overlap: manifest.grid.overlap, concurrency },
      conditions,
      panoramas: manifest.panoramas.map((p) => ({ imageId: p.imageId, datasetId: p.datasetId, position: p.position })),
      datasets: manifest.datasets,
      plan: stagePlan,
      mask,
      // 点の見積もりは目録に無いので、広げた範囲の表面積から求めた代表の点の上限を使い、芯は下限とする(見込み fewPoints を付けない)。
      estimates: (_, t) => ({ range: estimateRepresentatives(Number.MAX_SAFE_INTEGER, rangeBoxL(t.range), conditions.voxelSize), core: MESH_LIMITS.boxPointsMin }),
      state: (t) => (runs(t.name) ? { state: 'wait' } : { state: 'skipped', ...(stateOf.get(t.name)?.reason === undefined ? {} : { reason: stateOf.get(t.name)!.reason! }) }),
      run: (tiles) => selectRunTiles(tiles),
      concurrency,
      threads,
    },
    ctx,
  );
}
