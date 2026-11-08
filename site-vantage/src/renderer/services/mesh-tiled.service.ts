// 右パネルの「メッシュ化」の節のタイル化メッシュの状態(詳細設計 §19.5.1、機能設計 §18.8)。範囲の種類・選んだ階・タイル化の条件の写し・計画と見積もりの確認・
// 進捗・作業 ID と目録の写し・タイルの状態・タイルの選択・削った面と元に戻す履歴・印の入切・見比べの対象・TiledRun の生成と取り消しを signal で持つ。
// 状態の正は main で、mesh-tiled:changed で直す(作業 ID の合わない知らせは捨てる)。§17 の mesh.service.ts と同じ節に出すが、状態は別に持ち、
// どちらかに結果か実行があるときはもう一方の開始を押せなくする(錠は main が正)。Angular を知らない依存は deps で受ける(試験で差し替える)。
import { computed, signal } from '@angular/core';
import type { AiStatus } from '../../shared/ai-api.ts';
import type { AppSettings, AuthView, FloorView, SettingsPatch } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { MeshBridge, MeshConditions, MeshListItem, MeshMarkKind, MeshPanoramaRef, MeshStats } from '../../shared/mesh-api.ts';
import {
  checkTiledConditions,
  countTileStates,
  type MeshTiledBridge,
  type MeshTiledChanged,
  type MeshTiledConditions,
  type MeshTiledPlanned,
  type MeshTiledRangeRequest,
  type MeshTiledRunning,
  type MeshTiledTileGlb,
  type MeshTiledWorkSummary,
  type TileCounts,
  type TiledConcurrencyInfo,
  type TiledGridInfo,
  type TiledLevel,
  type TiledManifest,
  type TiledRange,
  type TiledRunState,
  type TiledStats,
  type TiledTileReason,
  type TileState,
} from '../../shared/mesh-tiled-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { ResultError } from '../../shared/result.ts';
import type { MeshTiledRunProbe } from '../../shared/test-probe.ts';
import { siteToTile, tileAt, tileCore, tileCount, tileName, type TileBox, type TileFrame } from '../../shared/tile-grid.ts';
import type { TiledRun } from '../mesh-tiled/tiled-run.ts';
import type { MeshRange, MeshReaderView } from './mesh.service.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';

/** 途中の結果の置き場の容量の警告(§19.9)。 */
export const TILED_CAPACITY_WARN_BYTES = 20 * 1024 ** 3;

export type MeshTiledServiceBridge = Pick<
  MeshTiledBridge,
  | 'meshTiledStart'
  | 'meshTiledCancel'
  | 'meshTiledWork'
  | 'meshTiledResume'
  | 'meshTiledOpenWork'
  | 'meshTiledLoad'
  | 'meshTiledRedo'
  | 'meshTiledTileGlb'
  | 'meshTiledDeleteFaces'
  | 'meshTiledSave'
  | 'meshTiledLibraryPrepare'
  | 'meshTiledExportPly'
  | 'meshTiledDiscard'
  | 'onMeshTiledChanged'
> &
  Pick<MeshBridge, 'meshPanoImage'>;

/** 1 回の実行の段取り(TiledRun)。 */
export type TiledRunPort = Pick<TiledRun, 'plan' | 'start' | 'cancel' | 'onChanged' | 'current'>;

export type TiledRangeKind = 'box' | 'floor';

/** タイルの表示の写し(目録のタイルの項目と mesh-tiled:changed の差分を合わせたもの)。 */
export interface TiledTileView {
  readonly name: string;
  readonly col: number;
  readonly row: number;
  readonly core: TileBox;
  readonly state: TileState;
  readonly reason?: TiledTileReason;
  readonly gen: number;
  readonly stats?: MeshStats;
  readonly levels?: readonly [TiledLevel, TiledLevel, TiledLevel];
}

/** 出している作業(実行のもの・途中の結果を開いたもの・保存した結果を開いたもの)。 */
export interface TiledWorkView {
  readonly workId: string;
  readonly range: TiledRange;
  readonly grid: TiledGridInfo;
  /** 格子の行優先の順。 */
  readonly tiles: readonly TiledTileView[];
  readonly panoramas: readonly MeshPanoramaRef[];
  /** 保存していなければ null。 */
  readonly resultId: string | null;
  readonly name: string | null;
}

/** 3D 表示の層が描く状態(view/mesh-tiled/tiled-layer.ts)。 */
export interface TiledDrawState {
  readonly work: TiledWorkView;
  readonly selected: ReadonlySet<string>;
  readonly running: ReadonlySet<string>;
  readonly deleted: ReadonlyMap<string, readonly number[]>;
  readonly markVisible: Readonly<Record<MeshMarkKind, boolean>>;
  readonly opacity: number;
  readonly outline: boolean;
}

/** 3D 表示の層の口。3D 表示ができる前は null。 */
export interface TiledViewPort {
  show(state: TiledDrawState): void;
  update(state: TiledDrawState): void;
  clear(): void;
}

export interface MeshTiledSitePort {
  handle(): number | null;
  datasets(): readonly { readonly id: number; readonly visible: boolean; readonly label: string }[];
  volumeSources(): FullResSource[];
}

export interface MeshTiledServiceDeps {
  readonly bridge: MeshTiledServiceBridge;
  status(): AiStatus | null;
  readonly settings: { settings(): AppSettings; patch(patch: SettingsPatch): Promise<boolean> };
  readonly site: MeshTiledSitePort;
  crop(): CropBox | null;
  /** ドールハウスの階の読み取り(読めていなければ null)。 */
  floors(): readonly FloorView[] | null;
  /** §17 のメッシュ化に結果か実行があるか。 */
  meshBusy(): boolean;
  /** 保存した結果の行を「保存した結果」の一覧(MeshService.items)へ足す。同じ ID の行は置き換える(機能設計 §18.10.1)。 */
  putSaved(row: MeshListItem): void;
  /** 1 回の実行の段取りを作る(view は点群の表示ができる前は null)。 */
  createRun(view: MeshReaderView | null): TiledRunPort;
  confirmDiscard(): Promise<boolean>;
  confirmOverwrite(name: string): Promise<boolean>;
  defaultName(at: Date): string;
  now(): Date;
}

export type TiledPhase = 'idle' | 'planning' | 'confirm' | 'starting' | 'running' | 'cancelling' | 'failed';
export type TiledOp = 'saving' | 'registering' | 'exporting' | 'loading' | 'discarding';
/** 開始を押せない理由。 */
export type TiledStartBlock = 'noSite' | 'noRange' | 'busy' | 'mesh' | 'running' | 'op' | 'probing' | null;

/** 範囲の幾何(R のフレームと W・D・H)と mesh-tiled:plan の範囲。 */
export interface TiledRangeGeometry {
  readonly request: MeshTiledRangeRequest;
  readonly frame: TileFrame;
  readonly size: Vec3;
}

/** 見比べの対象。glb は対象のタイルが済んでいるときの段 0、photo は写真。 */
export interface TiledComparing {
  readonly imageId: number;
  readonly tile: string | null;
  readonly tileState: TileState | null;
  readonly glb: MeshTiledTileGlb | null;
  readonly photo: Uint8Array | null;
}

export interface TiledHistoryEntry {
  readonly tile: string;
  readonly faces: readonly number[];
}

const MARKS_ON: Readonly<Record<MeshMarkKind, boolean>> = { far: true, filled: true, suspect: true, pointed: true };
const RUNNING: readonly TiledPhase[] = ['planning', 'confirm', 'starting', 'running', 'cancelling'];
const EMPTY_COUNTS: TileCounts = { wait: 0, done: 0, failed: 0, skipped: 0 };

/** 進捗に出す状態ごとの数(機能設計 §18.9.3)。目録では実行中のタイルも wait なので、running の名前の wait のタイルを待ちから実行中へ移す(和はタイルの数)。 */
export type TileProgressCounts = {
  readonly done: number;
  readonly failed: number;
  readonly skipped: number;
  readonly running: number;
  readonly wait: number;
};

export function progressCounts(tiles: readonly Pick<TiledTileView, 'name' | 'state'>[], running: readonly string[]): TileProgressCounts {
  const c = countTileStates(tiles);
  const names = new Set(running);
  const r = tiles.filter((t) => t.state === 'wait' && names.has(t.name)).length;
  return { done: c.done, failed: c.failed, skipped: c.skipped, running: r, wait: c.wait - r };
}

/** 階の範囲の幾何(区画を囲む矩形、床から上端まで、yaw 0、c は底面の中心)。選べない階は null。 */
export function floorGeometry(f: FloorView): TiledRangeGeometry | null {
  if (f.id === null || f.region === null || f.top === null || f.top - f.floor < 0.5) return null;
  const r = f.region;
  return {
    request: { kind: 'floor', floorId: f.id },
    frame: { center: [(r.xMin + r.xMax) / 2, (r.yMin + r.yMax) / 2, f.floor], yaw: 0 },
    size: [r.xMax - r.xMin, r.yMax - r.yMin, f.top - f.floor],
  };
}

/** 箱の範囲の幾何(c は箱の底面の中心)。 */
export const boxGeometry = (box: CropBox): TiledRangeGeometry => ({
  request: { kind: 'box', box },
  frame: { center: [box.center[0], box.center[1], box.center[2] - box.size[2] / 2], yaw: box.yaw },
  size: box.size,
});

/** 計画のタイルの列(蛇行の順)から、行優先の表示の写しを作る。 */
function viewOfPlan(workId: string, p: MeshTiledPlanned): TiledWorkView {
  const tiles = [...p.tiles]
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map((t): TiledTileView => ({ name: t.name, col: t.col, row: t.row, core: t.core, state: t.state, ...(t.reason === undefined ? {} : { reason: t.reason }), gen: 1 }));
  return { workId, range: p.range, grid: p.grid, tiles, panoramas: p.panoramas, resultId: null, name: null };
}

function viewOfManifest(workId: string, m: TiledManifest, resultId: string | null): TiledWorkView {
  const tiles = m.tiles.map((t): TiledTileView => ({
    name: t.name,
    col: t.col,
    row: t.row,
    core: t.core,
    state: t.state,
    ...(t.reason === undefined ? {} : { reason: t.reason }),
    gen: t.gen,
    ...(t.stats === undefined ? {} : { stats: t.stats }),
    ...(t.levels === undefined ? {} : { levels: t.levels }),
  }));
  return { workId, range: m.range, grid: m.grid, tiles, panoramas: m.panoramas, resultId, name: m.name ?? null };
}

const sortedUnion = (a: readonly number[], b: readonly number[]): number[] => [...new Set([...a, ...b])].sort((x, y) => x - y);

export class MeshTiledService {
  readonly #deps: MeshTiledServiceDeps;
  #generation = 0;
  #run: TiledRunPort | null = null;
  #runId: string | null = null;
  #view: TiledViewPort | null = null;
  #reader: MeshReaderView | null = null;

  readonly phase = signal<TiledPhase>('idle');
  readonly failure = signal<ResultError | null>(null);
  readonly rangeKind = signal<TiledRangeKind>('box');
  readonly floorId = signal<string | null>(null);
  /** 見積もりの確認の中身(確かめを閉じたら捨てる)。 */
  readonly planned = signal<MeshTiledPlanned | null>(null);
  /** 計画を作ったときに送った表示中のデータセットの名前(見積もりの確認の範囲に出す。機能設計 §18.8.3)。 */
  readonly planDatasets = signal<readonly string[]>([]);
  readonly work = signal<TiledWorkView | null>(null);
  /** main の実行の状態(mesh-tiled:changed の写し)。 */
  readonly runState = signal<TiledRunState>('idle');
  readonly stopReason = signal<string | null>(null);
  readonly stats = signal<TiledStats | null>(null);
  readonly runningTiles = signal<readonly MeshTiledRunning[]>([]);
  readonly remainingSec = signal<number | null>(null);
  readonly concurrency = signal<TiledConcurrencyInfo | null>(null);
  /** そのサイトの途中の結果の要約(mesh-tiled:work)。 */
  readonly workSummary = signal<MeshTiledWorkSummary | null>(null);
  readonly selected = signal<ReadonlySet<string>>(new Set());
  /** タイルごとの削った面(細かい段の面の番号の昇順)。 */
  readonly deleted = signal<ReadonlyMap<string, readonly number[]>>(new Map());
  readonly history = signal<readonly TiledHistoryEntry[]>([]);
  readonly markVisible = signal<Readonly<Record<MeshMarkKind, boolean>>>(MARKS_ON);
  readonly outline = signal(true);
  readonly comparing = signal<TiledComparing | null>(null);
  readonly op = signal<TiledOp | null>(null);
  readonly opError = signal<ResultError | null>(null);
  /** 登録の準備の結果(ライブラリへ渡す目録のファイル名とファイルの列)。 */
  readonly libraryPrepared = signal<{ readonly opId: string; readonly fileName: string; readonly files: readonly string[]; readonly bytes: number } | null>(null);

  readonly status = computed(() => this.#deps.status());
  readonly conditions = computed<MeshConditions>(() => this.#deps.settings.settings().mesh);
  readonly tiled = computed<MeshTiledConditions>(() => this.#deps.settings.settings().meshTiled);
  readonly running = computed(() => RUNNING.includes(this.phase()));
  readonly usable = computed(() => this.status()?.mesh.meshing.usable === true);
  /** 選べる階(区画と上端を持つもの)。 */
  readonly floorChoices = computed(() => (this.#deps.floors() ?? []).map((f) => ({ floor: f, geometry: floorGeometry(f) })));
  readonly geometry = computed<TiledRangeGeometry | null>(() => {
    if (this.rangeKind() === 'box') {
      const box = this.#deps.crop();
      return box === null ? null : boxGeometry(box);
    }
    const id = this.floorId();
    return this.floorChoices().find((c) => c.floor.id === id)?.geometry ?? null;
  });
  /** 範囲が閾値を超えてタイルに分けるか。 */
  readonly exceeds = computed(() => {
    const g = this.geometry();
    const t = this.tiled().threshold;
    return g !== null && (g.size[0] > t || g.size[1] > t);
  });
  /** タイル化で流すか: 範囲が閾値を超えるか、階の全体で選べる階を選んでいない(詳細設計 §19.5.1)。閾値以下の範囲は §16 の 1 つの箱で流す。 */
  readonly useTiled = computed(() => this.exceeds() || (this.rangeKind() === 'floor' && this.geometry() === null));
  /** §16 の 1 つの箱で流す範囲(機能設計 §18.2.1)。クロップの箱はそのまま、階は区画を囲む角 0 の箱(床から上端)と階の ID。タイル化で流すとき・範囲が無いときは null。 */
  readonly singleRange = computed<MeshRange | null>(() => {
    const g = this.geometry();
    if (g === null || this.exceeds()) return null;
    if (g.request.kind === 'box') return { box: g.request.box };
    const c = g.frame.center;
    return { box: { center: [c[0], c[1], c[2] + g.size[2] / 2], size: [g.size[0], g.size[1], g.size[2]], yaw: 0 }, floorId: g.request.floorId };
  });
  readonly gridPreview = computed(() => {
    const g = this.geometry();
    if (g === null) return null;
    const cols = tileCount(g.size[0], this.tiled().tileSize);
    const rows = tileCount(g.size[1], this.tiled().tileSize);
    return { cols, rows, count: cols * rows };
  });
  readonly startBlock = computed<TiledStartBlock>(() => {
    if (this.running()) return 'running';
    if (this.op() !== null) return 'op';
    const s = this.status();
    if (s === null || s.mesh.reasons.includes('probing')) return 'probing';
    if (this.#deps.site.handle() === null) return 'noSite';
    if (this.geometry() === null) return 'noRange';
    if (this.#deps.meshBusy()) return 'mesh';
    if (s.running !== null && s.running !== 'meshTiled') return 'busy';
    return null;
  });
  readonly canStart = computed(() => this.usable() && this.startBlock() === null);
  /** §17 のメッシュ化の開始を止めるか(結果か実行がある)。 */
  readonly active = computed(() => this.running() || this.work() !== null);
  readonly counts = computed<TileCounts>(() => {
    const w = this.work();
    return w === null ? EMPTY_COUNTS : countTileStates(w.tiles);
  });
  /** 進捗の状態ごとの数(実行中のタイルを待ちから除く)。 */
  readonly progress = computed<TileProgressCounts>(() => progressCounts(this.work()?.tiles ?? [], this.runningTiles().map((r) => r.name)));
  readonly capacityWarning = computed(() => (this.workSummary()?.bytes ?? 0) > TILED_CAPACITY_WARN_BYTES);
  readonly ops = computed(() => {
    const has = this.work() !== null;
    const free = has && this.op() === null && !this.running();
    const one = this.selected().size === 1;
    return {
      compare: free && this.usable(),
      deleteFaces: free && this.usable(),
      undo: free && this.history().length > 0,
      redo: free && this.usable() && this.selected().size > 0,
      save: free,
      register: free,
      plyTile: free && one,
      plyAll: free,
      close: free,
      discard: free,
    };
  });

  constructor(deps: MeshTiledServiceDeps) {
    this.#deps = deps;
    deps.bridge.onMeshTiledChanged((c) => this.#onChanged(c));
  }

  /** 点群の表示ができた(閉じたら null)。 */
  attachReader(view: MeshReaderView | null): void {
    this.#reader = view;
  }

  attachView(view: TiledViewPort | null): void {
    this.#view?.clear();
    this.#view = view;
    const s = this.drawState();
    if (view !== null && s !== null) view.show(s);
  }

  drawState(): TiledDrawState | null {
    const work = this.work();
    if (work === null) return null;
    return {
      work,
      selected: this.selected(),
      running: new Set(this.runningTiles().map((r) => r.name)),
      deleted: this.deleted(),
      markVisible: this.markVisible(),
      opacity: this.conditions().opacity,
      outline: this.outline(),
    };
  }

  #update(): void {
    const s = this.drawState();
    if (s !== null) this.#view?.update(s);
  }

  #show(): void {
    const s = this.drawState();
    if (s !== null) this.#view?.show(s);
  }

  // ---- 範囲と条件 ----

  setRangeKind(kind: TiledRangeKind): void {
    if (!this.running()) this.rangeKind.set(kind);
  }

  setFloor(id: string | null): void {
    if (!this.running()) this.floorId.set(id);
  }

  /** タイル化の条件を変える。実行の間・範囲の外・閾値を超えるタイルの大きさは受けず、誤りの項目を返す。 */
  setTiledConditions(patch: Partial<MeshTiledConditions>): keyof MeshTiledConditions | 'running' | null {
    if (this.running()) return 'running';
    const r = checkTiledConditions({ ...this.tiled(), ...patch });
    if (!r.ok) return r.field ?? 'threshold';
    void this.#deps.settings.patch({ meshTiled: patch });
    return null;
  }

  setMarkVisible(kind: MeshMarkKind, on: boolean): void {
    this.markVisible.set({ ...this.markVisible(), [kind]: on });
    this.#update();
  }

  setOutline(on: boolean): void {
    this.outline.set(on);
    this.#update();
  }

  // ---- サイトとログイン ----

  /** 開いているサイトが変わった: 実行を取り消し(main も取り消して paused にする)、表示を閉じ、途中の結果の要約を読む。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#abandon();
    this.workSummary.set(null);
    if (handle === null) return;
    await this.refreshWork();
  }

  authChanged(auth: AuthView | null): void {
    if (auth?.state === 'loggedIn') return;
    if (this.#run !== null || this.work() !== null) this.#abandon();
  }

  /** 途中の結果の要約を読み直す。 */
  async refreshWork(): Promise<void> {
    const handle = this.#deps.site.handle();
    if (handle === null) return;
    const generation = this.#generation;
    const r = await this.#deps.bridge.meshTiledWork(handle);
    if (generation !== this.#generation) return;
    this.workSummary.set(r.ok ? r.value : null);
  }

  #abandon(): void {
    this.#generation++;
    const run = this.#run;
    if (run !== null) void run.cancel();
    this.#run = null;
    this.#runId = null;
    this.planned.set(null);
    this.#clearWork();
    this.phase.set('idle');
    this.failure.set(null);
  }

  #clearWork(): void {
    this.work.set(null);
    this.stats.set(null);
    this.runningTiles.set([]);
    this.remainingSec.set(null);
    this.concurrency.set(null);
    this.runState.set('idle');
    this.stopReason.set(null);
    this.selected.set(new Set());
    this.deleted.set(new Map());
    this.history.set([]);
    this.markVisible.set(MARKS_ON);
    this.comparing.set(null);
    this.#view?.clear();
  }

  // ---- 知らせ ----

  #onChanged(c: MeshTiledChanged): void {
    const w = this.work();
    if (w === null || c.workId !== w.workId) return;
    if (c.tiles.length > 0) {
      const byName = new Map(c.tiles.map((t) => [t.name, t]));
      const tiles = w.tiles.map((t): TiledTileView => {
        const u = byName.get(t.name);
        if (u === undefined) return t;
        const stats = u.stats ?? t.stats;
        const levels = u.levels ?? t.levels;
        return {
          name: t.name,
          col: t.col,
          row: t.row,
          core: t.core,
          state: u.state,
          gen: u.gen,
          ...(u.reason === undefined ? {} : { reason: u.reason }),
          ...(stats === undefined ? {} : { stats }),
          ...(levels === undefined ? {} : { levels }),
        };
      });
      this.work.set({ ...w, tiles });
    }
    this.stats.set(c.stats);
    this.runningTiles.set(c.running);
    this.remainingSec.set(c.remainingSec);
    this.concurrency.set(c.concurrency);
    this.runState.set(c.state);
    this.stopReason.set(c.reason ?? null);
    this.#run?.onChanged(c);
    if ((c.state === 'done' || c.state === 'paused') && (this.phase() === 'running' || this.phase() === 'cancelling')) {
      this.#run = null;
      this.#runId = null;
      this.phase.set('idle');
      void this.refreshWork();
    }
    this.#update();
  }

  // ---- 計画と実行 ----

  /** 計画を作り、見積もりの確認を開く。 */
  async plan(): Promise<void> {
    const g = this.geometry();
    const handle = this.#deps.site.handle();
    if (!this.canStart() || g === null || handle === null) return;
    const generation = ++this.#generation;
    const shown = this.#deps.site.datasets().filter((d) => d.visible);
    const ids = shown.map((d) => d.id);
    const set = new Set(ids);
    this.planDatasets.set(shown.map((d) => d.label));
    const run = this.#deps.createRun(this.#reader);
    this.#run = run;
    this.failure.set(null);
    this.phase.set('planning');
    const outcome = await run.plan({
      handle,
      request: g.request,
      frame: g.frame,
      size: g.size,
      sources: this.#deps.site.volumeSources().filter((s) => set.has(s.id)),
      datasets: ids,
      conditions: this.conditions(),
      tiled: this.tiled(),
    });
    if (generation !== this.#generation) return;
    if (outcome.kind === 'cancelled') return this.#toIdle();
    if (outcome.kind === 'failed') return this.#fail(outcome.error);
    if (!outcome.result.ok) return this.#fail(outcome.result.error);
    this.planned.set(outcome.result.value);
    this.phase.set('confirm');
  }

  /** 見積もりの確認を閉じる(計画を捨てる)。 */
  cancelPlan(): void {
    if (this.phase() !== 'confirm' && this.phase() !== 'planning') return;
    this.#generation++;
    const run = this.#run;
    if (this.phase() === 'planning' && run !== null) void run.cancel();
    this.#toIdle();
  }

  #toIdle(): void {
    this.#run = null;
    this.#runId = null;
    this.planned.set(null);
    this.phase.set('idle');
  }

  #fail(error: ResultError): void {
    this.#run = null;
    this.#runId = null;
    this.planned.set(null);
    this.phase.set('failed');
    this.failure.set(error);
  }

  /** 見積もりの確認で始める。途中の結果があるときは捨てる許可を付ける。 */
  async start(): Promise<void> {
    const p = this.planned();
    const run = this.#run;
    if (p === null || run === null || this.phase() !== 'confirm') return;
    const generation = this.#generation;
    const discard = this.workSummary() !== null;
    this.phase.set('starting');
    const r = await this.#deps.bridge.meshTiledStart({ planId: p.planId, discard });
    if (generation !== this.#generation) return;
    if (!r.ok) return this.#fail(r.error);
    this.planned.set(null);
    this.#clearWork();
    this.work.set(viewOfPlan(r.value.runId, p));
    this.#show();
    await this.#drive(run, r.value.runId, generation);
  }

  /** 実行を流す(TiledRun の準備の終わりまで)。 */
  async #drive(run: TiledRunPort, runId: string, generation: number): Promise<void> {
    this.#run = run;
    this.#runId = runId;
    this.runState.set('running');
    this.phase.set('running');
    const ids = new Set(this.#deps.site.datasets().map((d) => d.id));
    const outcome = await run.start(runId, this.#deps.site.volumeSources().filter((s) => ids.has(s.id)));
    if (generation !== this.#generation || this.#run !== run) return;
    if (outcome.kind === 'failed') {
      this.failure.set(outcome.error);
      return;
    }
    if (outcome.kind === 'cancelled') {
      this.#run = null;
      this.#runId = null;
      this.phase.set('idle');
    }
    // ended: main の done・paused の知らせで節を戻す。
  }

  /** 取り消す。済んだタイルは残り、中断になる。 */
  async cancel(): Promise<void> {
    const run = this.#run;
    if (run === null || (this.phase() !== 'running' && this.phase() !== 'starting')) return;
    this.phase.set('cancelling');
    await run.cancel();
    if (this.#run === run) {
      this.#run = null;
      this.#runId = null;
    }
    if (this.#run === null) {
      this.phase.set('idle');
      void this.refreshWork();
    }
  }

  /** 途中の結果を開く(見るため)。 */
  async openWork(): Promise<boolean> {
    const handle = this.#deps.site.handle();
    if (handle === null || this.running()) return false;
    const generation = this.#generation;
    this.op.set('loading');
    const r = await this.#deps.bridge.meshTiledOpenWork(handle);
    this.op.set(null);
    if (generation !== this.#generation) return false;
    if (!r.ok) {
      this.opError.set(r.error);
      return false;
    }
    this.#clearWork();
    this.work.set(viewOfManifest(r.value.workId, r.value.manifest, r.value.manifest.work?.base?.resultId ?? null));
    this.stats.set(r.value.manifest.stats);
    this.runState.set(r.value.manifest.work?.state ?? 'done');
    this.#show();
    return true;
  }

  /** 再開する(途中の結果を開いてから流す)。 */
  async resume(): Promise<void> {
    const handle = this.#deps.site.handle();
    if (handle === null || this.running() || !this.usable()) return;
    if (!(await this.openWork())) return;
    const generation = this.#generation;
    const r = await this.#deps.bridge.meshTiledResume(handle);
    if (generation !== this.#generation) return;
    if (!r.ok) {
      this.opError.set(r.error);
      return;
    }
    const w = this.work();
    if (w !== null) this.work.set({ ...w, workId: r.value.runId });
    await this.#drive(this.#deps.createRun(this.#reader), r.value.runId, generation);
  }

  /** 保存した結果(タイル化)を開く。 */
  async load(resultId: string): Promise<void> {
    const handle = this.#deps.site.handle();
    if (handle === null || this.running()) return;
    const generation = this.#generation;
    const discard = this.workSummary() !== null;
    if (discard && !(await this.#deps.confirmDiscard())) return;
    this.op.set('loading');
    const r = await this.#deps.bridge.meshTiledLoad(handle, resultId, discard);
    this.op.set(null);
    if (generation !== this.#generation) return;
    if (!r.ok) {
      this.opError.set(r.error);
      return;
    }
    this.#clearWork();
    this.work.set(viewOfManifest(r.value.workId, r.value.manifest, resultId));
    this.stats.set(r.value.manifest.stats);
    this.runState.set('done');
    this.#show();
    void this.refreshWork();
  }

  /** 選んだタイルをやり直す(人が削った面を含むなら確かめる)。 */
  async redo(): Promise<void> {
    const w = this.work();
    if (w === null || !this.ops().redo) return;
    const tiles = [...this.selected()];
    const edited = tiles.some((t) => (this.deleted().get(t)?.length ?? 0) > 0);
    if (edited && !(await this.#deps.confirmDiscard())) return;
    const generation = this.#generation;
    const r = await this.#deps.bridge.meshTiledRedo({ workId: w.workId, tiles, conditions: this.conditions(), discardEdits: edited });
    if (generation !== this.#generation) return;
    if (!r.ok) {
      this.opError.set(r.error);
      return;
    }
    const deleted = new Map(this.deleted());
    for (const t of tiles) deleted.delete(t);
    this.deleted.set(deleted);
    this.history.set(this.history().filter((h) => !tiles.includes(h.tile)));
    this.work.set({ ...w, workId: r.value.runId });
    await this.#drive(this.#deps.createRun(this.#reader), r.value.runId, generation);
  }

  /** 閉じる(途中の結果の置き場に残るので確かめない)。 */
  close(): void {
    if (this.running()) return;
    this.#clearWork();
    this.phase.set('idle');
    this.failure.set(null);
    void this.refreshWork();
  }

  /** 途中の結果を捨てる(確認の後)。 */
  async discard(): Promise<void> {
    const w = this.work();
    if (this.running()) return;
    if (!(await this.#deps.confirmDiscard())) return;
    let workId = w?.workId ?? null;
    if (workId === null) {
      const handle = this.#deps.site.handle();
      if (handle === null) return;
      const opened = await this.#deps.bridge.meshTiledOpenWork(handle);
      if (!opened.ok) return;
      workId = opened.value.workId;
    }
    this.op.set('discarding');
    await this.#deps.bridge.meshTiledDiscard(workId).catch(() => undefined);
    this.op.set(null);
    this.#clearWork();
    this.workSummary.set(null);
  }

  // ---- タイルの選択と面の削除 ----

  selectTiles(names: readonly string[], mode: 'replace' | 'add' = 'replace'): void {
    const next = mode === 'replace' ? new Set<string>() : new Set(this.selected());
    for (const n of names) next.add(n);
    this.selected.set(next);
    this.#update();
  }

  clearSelection(): void {
    this.selected.set(new Set());
    this.#update();
  }

  #tile(name: string): TiledTileView | undefined {
    return this.work()?.tiles.find((t) => t.name === name);
  }

  #sendDeleted(tile: string): void {
    const w = this.work();
    if (w === null) return;
    void this.#deps.bridge.meshTiledDeleteFaces({ workId: w.workId, tile, deleted: [...(this.deleted().get(tile) ?? [])] });
  }

  /** タイルの面を削る。その変化を履歴に積み、そのタイルの今の全体を送る。 */
  deleteFaces(tile: string, faces: readonly number[]): void {
    if (!this.ops().deleteFaces || this.#tile(tile)?.state !== 'done') return;
    const before = this.deleted().get(tile) ?? [];
    const has = new Set(before);
    const added = [...new Set(faces)].filter((f) => Number.isSafeInteger(f) && f >= 0 && !has.has(f)).sort((a, b) => a - b);
    if (added.length === 0) return;
    const next = new Map(this.deleted());
    next.set(tile, sortedUnion(before, added));
    this.deleted.set(next);
    this.history.set([...this.history(), { tile, faces: added }]);
    this.#sendDeleted(tile);
    this.#update();
  }

  undo(): void {
    const h = this.history();
    const last = h[h.length - 1];
    if (last === undefined) return;
    const drop = new Set(last.faces);
    const next = new Map(this.deleted());
    const rest = (next.get(last.tile) ?? []).filter((f) => !drop.has(f));
    if (rest.length === 0) next.delete(last.tile);
    else next.set(last.tile, rest);
    this.deleted.set(next);
    this.history.set(h.slice(0, -1));
    this.#sendDeleted(last.tile);
    this.#update();
  }

  // ---- 見比べ ----

  /** パノラマの撮影位置が属するタイル(tileAt。範囲の外は頭打ちで端のタイル)。 */
  tileOfPosition(position: Vec3): string | null {
    const w = this.work();
    if (w === null) return null;
    const p = siteToTile(position, { center: w.range.center, yaw: w.range.yaw });
    const { col, row } = tileAt({ size: w.range.size, tileSize: w.grid.tileSize, cols: w.grid.cols, rows: w.grid.rows }, p[0], p[1]);
    return tileName(col, row);
  }

  /** 見比べを開く。対象は撮影位置を芯に含むタイルで、その段 0 の面だけを読む。済んでいなければ写真だけ。 */
  async openCompare(imageId: number): Promise<void> {
    const w = this.work();
    if (w === null || !this.ops().compare) return;
    const pano = w.panoramas.find((p) => p.imageId === imageId);
    if (pano === undefined) return;
    const tile = this.tileOfPosition(pano.position);
    const state = tile === null ? null : (this.#tile(tile)?.state ?? null);
    const generation = this.#generation;
    let glb: MeshTiledTileGlb | null = null;
    if (tile !== null && state === 'done') {
      const g = await this.#deps.bridge.meshTiledTileGlb({ workId: w.workId, tile, level: 0 });
      if (g.ok) glb = g.value;
    }
    // 写真はタイル化の作業 ID とタイルの名前で指す(詳細設計 §19.5.5)。
    const photo = tile === null ? await this.#deps.bridge.meshPanoImage(w.workId, imageId) : await this.#deps.bridge.meshPanoImage(w.workId, imageId, tile);
    if (generation !== this.#generation || this.work() !== w) return;
    this.comparing.set({ imageId, tile, tileState: state, glb, photo: photo.ok ? photo.value : null });
  }

  closeCompare(): void {
    this.comparing.set(null);
  }

  // ---- 保存・登録・PLY ----

  suggestedName(): string {
    return this.work()?.name ?? this.#deps.defaultName(this.#deps.now());
  }

  async save(name: string): Promise<boolean> {
    const w = this.work();
    if (w === null || !this.ops().save) return false;
    this.op.set('saving');
    this.opError.set(null);
    try {
      let r = await this.#deps.bridge.meshTiledSave({ workId: w.workId, name, overwrite: false });
      if (r.ok && r.value.state === 'nameTaken') {
        if (!(await this.#deps.confirmOverwrite(name))) return false;
        r = await this.#deps.bridge.meshTiledSave({ workId: w.workId, name, overwrite: true });
      }
      if (this.work() !== w) return false;
      if (!r.ok) {
        this.opError.set(r.error);
        return false;
      }
      if (r.value.state !== 'saved') {
        this.opError.set({ kind: 'mesh', reason: 'tooLarge' });
        return false;
      }
      // 保存で削った面のあるタイルは作り直されたので、写しを替えて削った面と履歴を空にする。
      this.work.set(viewOfManifest(w.workId, r.value.manifest, r.value.resultId));
      this.stats.set(r.value.manifest.stats);
      this.deleted.set(new Map());
      this.history.set([]);
      this.#show();
      // 一覧に行を足し、途中の結果の要約を読み直す(保存が成り立った作業は途中の結果に数えない。機能設計 §18.9.5)。
      const m = r.value.manifest;
      this.#deps.putSaved({
        id: r.value.resultId,
        name: m.name ?? name,
        faces: m.tiles.reduce((sum, t) => sum + (t.levels?.[0].faces ?? 0), 0),
        savedAt: m.savedAt ?? this.#deps.now().toISOString(),
        readable: true,
        kind: 'meshTiled',
        tiles: m.tiles.length,
      });
      void this.refreshWork();
      return true;
    } finally {
      this.op.set(null);
    }
  }

  /** ライブラリへ登録の準備(目録と全タイルの GLB を library の区画へ写す)。 */
  async register(opId: string): Promise<boolean> {
    const w = this.work();
    if (w === null || !this.ops().register) return false;
    this.op.set('registering');
    this.opError.set(null);
    const r = await this.#deps.bridge.meshTiledLibraryPrepare({ workId: w.workId, opId });
    this.op.set(null);
    if (!r.ok) {
      this.opError.set(r.error);
      return false;
    }
    this.libraryPrepared.set({ opId, ...r.value });
    return true;
  }

  /** PLY に書き出す(タイルを 1 つ選んでいればそのタイル、tile が null なら全体)。面の数の警告は confirm で確かめる。 */
  async exportPly(tile: string | null, confirmFaces: (faces: number) => Promise<boolean>): Promise<boolean> {
    const w = this.work();
    if (w === null || (tile === null ? !this.ops().plyAll : !this.ops().plyTile)) return false;
    this.op.set('exporting');
    this.opError.set(null);
    try {
      let r = await this.#deps.bridge.meshTiledExportPly({ workId: w.workId, tile, warned: false });
      if (r.ok && 'warn' in r.value) {
        if (!(await confirmFaces(r.value.warn.faces))) return false;
        r = await this.#deps.bridge.meshTiledExportPly({ workId: w.workId, tile, warned: true });
      }
      if (!r.ok) {
        this.opError.set(r.error);
        return false;
      }
      return 'written' in r.value && r.value.written;
    } finally {
      this.op.set(null);
    }
  }

  // ---- 試験の口 ----

  /** meshTiledRun() の renderer の側。作業を開いていなければ途中の結果の要約の状態と数、要約も無ければ今の状態(idle)と 0 を返す。 */
  probe(): MeshTiledRunProbe {
    const w = this.work();
    if (w === null) {
      const s = this.workSummary();
      return { state: s?.state ?? this.runState(), counts: s?.counts ?? EMPTY_COUNTS, n: null, running: [] };
    }
    const order = new Map(w.tiles.map((t) => [t.name, (t.row % 2 === 0 ? t.col : w.grid.cols - 1 - t.col) + t.row * w.grid.cols]));
    const running = this.runningTiles().map((r) => r.name).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    return { state: this.runState(), counts: this.counts(), n: this.concurrency()?.n ?? null, running };
  }

  /** meshTiledLayer() の renderer の側(タイルごとの状態)。 */
  tileStates(): Readonly<Record<string, TileState>> {
    const out: Record<string, TileState> = {};
    for (const t of this.work()?.tiles ?? []) out[t.name] = t.state;
    return out;
  }

  /** 選んだタイルの芯の値(R)。範囲が無ければ null。 */
  coreOf(name: string): TileBox | null {
    const w = this.work();
    const t = w?.tiles.find((x) => x.name === name);
    if (w === undefined || w === null || t === undefined) return null;
    return tileCore(w.range.size, w.grid.tileSize, t.col, t.row);
  }
}
