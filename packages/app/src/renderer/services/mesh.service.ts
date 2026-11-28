// 右パネルの「メッシュ化」の節の状態・条件・段階の予定・進捗・結果・削った面と元に戻す履歴・印の入切・指摘の列・MeshRun の生成と取り消し
// (詳細設計 §17.5.1・§17.5.2、機能設計 §16.8・§16.10)。状態は signal。Angular を知らない依存は deps で受ける(試験で差し替える)。
// 階層の段階(広げた範囲と交わるノードの選びと見積もり)はここで行い、見積もりが 5,000 万を超えれば mesh:prepare を呼ばずに止める。
// サイトの世代が変わる・ログイン状態を失うと実行を取り消し、出している結果を捨てる(main も作業を捨てる。§17.4.1 の破棄)。
import { computed, signal } from '@angular/core';
import type { AiStatus } from '../../shared/ai-api.ts';
import type { AppSettings, AuthView, SettingsPatch } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import {
  type MeshBridge,
  type MeshBuilt,
  type MeshConditions,
  type MeshListItem,
  type MeshMarkKind,
  type MeshPanoramaRecord,
  type MeshPlanItem,
  type MeshPointedFaces,
  type MeshPointedRecord,
  type MeshPrepareRange,
  type MeshRecordConditions,
  type MeshStats,
  type MeshVariant,
  MESH_LIMITS,
  MESH_MARK,
  MESH_STAGES,
  checkMeshConditions,
} from '../../shared/mesh-api.ts';
import { boxFraction, boxInLocal, expandBox, frameOfBox } from '../../shared/mesh-box.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { MeshLayerProbe, MeshRunProbe } from '../../shared/test-probe.ts';
import type { ResultError } from '../../shared/result.ts';
import { markCounts } from '../mesh/mesh-marks.ts';
import type { MeshRun, MeshRunOutcome, MeshRunProgress, MeshPointedRunItem } from '../mesh/mesh-run.ts';
import type { CloudView } from '../view/cloud-view.ts';
import type { FullResSource, NodeFilter, PlannedNode } from '../volume/full-res-reader.ts';

/** 点の読み取りが使うビューの口(表示が保持しているノードの写しと、表示と共有の読み込み途中の予算)。 */
export type MeshReaderView = Pick<CloudView, 'retainedPositions' | 'retainedIndices' | 'retainedColors' | 'loadBudget'>;

export type MeshServiceBridge = Pick<
  MeshBridge,
  'meshPrepare' | 'meshList' | 'meshLoad' | 'meshSave' | 'meshDelete' | 'meshGlb' | 'meshExportPly' | 'meshDiscard' | 'meshCancel' | 'onMeshProgress'
>;

export type MeshRunPort = Pick<MeshRun, 'start' | 'cancel' | 'state' | 'progress' | 'probe' | 'onBuildProgress'>;

/** MeshRun の呼び手の口(層を作る・指摘の 6 面を描く)。 */
export interface MeshRunHooks {
  changed(): void;
  /** 結果を受けた直後(指摘の前)。層を作る。 */
  onBuilt(built: MeshBuilt): Promise<void>;
  renderFaces(position: Vec3): Promise<{ readonly faces: readonly Uint8Array[]; readonly ids: readonly Uint32Array[] }>;
}

/** 3D 表示の層の口(view/mesh/mesh-controller.ts)。3D 表示ができる前は null。 */
export interface MeshViewPort {
  /** 結果を出す(GLB を読み直す)。 */
  show(view: MeshDrawState & { readonly glb: Uint8Array }): Promise<void>;
  /** 削った面・印の入切・表示の切り替え・選んだ面を替える(GLB を読み直さない)。 */
  update(view: MeshDrawState): void;
  clear(): void;
  renderFaces(position: Vec3, deleted: Uint8Array): Promise<{ readonly faces: readonly Uint8Array[]; readonly ids: readonly Uint32Array[] }>;
}

export type MeshDisplay = 'cloud' | 'mesh' | 'overlay';

/** 層が描く状態。 */
export interface MeshDrawState {
  readonly box: CropBox;
  readonly marks: Uint8Array;
  readonly deleted: Uint8Array;
  readonly selected: ReadonlySet<number>;
  readonly markVisible: Readonly<Record<MeshMarkKind, boolean>>;
  readonly display: MeshDisplay;
  readonly opacity: number;
  readonly panoramas: readonly { readonly imageId: number; readonly position: Vec3; readonly used: boolean }[];
}

/** サービスが使うサイトの口(SiteService)。 */
export interface MeshSitePort {
  handle(): number | null;
  datasets(): readonly { readonly id: number; readonly label?: string; readonly visible: boolean }[];
  volumeSources(): FullResSource[];
}

/** §16 の 1 つの箱で流す範囲(クロップの箱か、閾値以下の階の全体を角 0 の箱にしたもの。機能設計 §18.2.1)。floorId は階の範囲のときだけ。 */
export interface MeshRange {
  readonly box: CropBox;
  readonly floorId?: string;
}

export interface MeshServiceDeps {
  readonly bridge: MeshServiceBridge;
  status(): AiStatus | null;
  readonly settings: { settings(): AppSettings; patch(patch: SettingsPatch): Promise<boolean> };
  readonly site: MeshSitePort;
  /** クロップしている箱(クロップしていなければ null)。 */
  crop(): CropBox | null;
  /** 今の範囲(範囲の種類と階の選択に従う。無ければ crop() の箱)。決まらなければ null。 */
  range?(): MeshRange | null;
  /** 階層の段階(FullResReader.plan)。失敗は投げる。 */
  planNodes(sources: readonly FullResSource[], filter: NodeFilter, signal: AbortSignal, view: MeshReaderView | null): Promise<PlannedNode[]>;
  /** 1 回の実行を作る(view は 3D 表示ができる前は null)。 */
  createRun(hooks: MeshRunHooks, view: MeshReaderView | null): MeshRunPort;
  /** 球の点の見積もりの上限(点の保持の上限)。 */
  depthPointsMax(): number;
  /** 保存していない結果・削った面を捨ててよいか確かめる。 */
  confirmDiscard(): Promise<boolean>;
  /** 同じ名前の結果を上書きしてよいか。 */
  confirmOverwrite(name: string): Promise<boolean>;
  /** 保存した結果を消してよいか。 */
  confirmDelete(name: string): Promise<boolean>;
  /** 保存の既定の名前(「メッシュ YYYY-MM-DD hh:mm」)。 */
  defaultName(at: Date): string;
  now(): Date;
  /** タイル化メッシュに結果か実行があるか(あれば開始を押せない。詳細設計 §19.5.1)。 */
  tiledActive?(): boolean;
}

/** 節の状態(機能設計 §16.8.7 の状態表の行)。 */
export type MeshSectionKind = 'hidden' | 'listOnly' | 'probing' | 'unusable' | 'usable' | 'running' | 'done' | 'failed';

/** この範囲をメッシュ化を押せない理由。 */
export type MeshRunBlock = 'noSite' | 'noCrop' | 'busy' | 'probing' | 'running' | 'op' | 'tiled' | null;

export type MeshPhase = 'idle' | 'planning' | 'preparing' | 'running' | 'cancelling' | 'failed';

export type MeshOp = 'saving' | 'registering' | 'exporting' | 'loading' | 'deleting';

/** 出している結果(実行のもの・開き直したもの)。 */
export interface MeshResultView {
  readonly workId: string;
  /** 保存していなければ null。 */
  readonly resultId: string | null;
  readonly name: string | null;
  readonly box: CropBox;
  readonly datasets: readonly number[];
  readonly panoramas: readonly MeshPanoramaRecord[];
  readonly stats: MeshStats;
  readonly conditions: MeshRecordConditions;
  readonly ranAt: string;
  readonly variant: MeshVariant;
  /** 使ったデータセットの名前(統計の条件。機能設計 §16.8.2)。 */
  readonly datasetNames: readonly string[];
  /** 推論の部品の形(Windows・WSL2。分からなければ null)。 */
  readonly form: 'native' | 'wsl' | null;
  readonly glb: Uint8Array;
  readonly marks: Uint8Array;
  readonly distances: Float32Array;
  readonly pointedItems: readonly MeshPointedRecord[];
  readonly pointedFaces: readonly MeshPointedFaces[];
}

export const MESH_MARK_ALL_ON: Readonly<Record<MeshMarkKind, boolean>> = { far: true, filled: true, suspect: true, pointed: true };

const RUNNING_PHASES: readonly MeshPhase[] = ['planning', 'preparing', 'running', 'cancelling'];

/** 実行の前に出す段階の予定(main の mesh-plan.ts の planStages と同じ決め方)。 */
export function previewPlan(status: AiStatus | null, holeFill: boolean): { readonly plan: MeshPlanItem[]; readonly mask: { readonly state: 'run' | 'skip'; readonly reason?: MeshPlanItem['reason'] } } {
  const m = status?.mesh ?? null;
  const plan = MESH_STAGES.map((stage): MeshPlanItem => {
    if (stage === 'holes') {
      if (m !== null && !m.holes.usable && m.holes.reason !== 'conditionOff') return { stage, state: 'skip', reason: m.holes.reason ?? 'noGpu' };
      return holeFill && m?.holes.usable === true ? { stage, state: 'run' } : { stage, state: 'skip', reason: holeFill ? (m?.holes.reason ?? 'noGpu') : 'conditionOff' };
    }
    if (stage === 'pointing') return m?.pointing.usable === true ? { stage, state: 'run' } : { stage, state: 'skip', reason: m?.pointing.reason ?? 'noSentenceTier' };
    return { stage, state: 'run' };
  });
  const mask = m?.mask.usable === true ? ({ state: 'run' } as const) : ({ state: 'skip', reason: m?.mask.reason ?? 'noSam' } as const);
  return { plan, mask };
}

const sortList = (items: readonly MeshListItem[]): MeshListItem[] => [...items].sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));

const deletedList = (deleted: Uint8Array): number[] => {
  const out: number[] = [];
  for (let f = 0; f < deleted.length; f++) if (deleted[f] !== 0) out.push(f);
  return out;
};

/** 指摘の面の印のビット 8 を立てた写し。 */
function withPointed(marks: Uint8Array, pointed: readonly MeshPointedFaces[]): Uint8Array {
  const out = marks.slice();
  for (const p of pointed) for (const f of p.faces) if (f < out.length) out[f] = out[f]! | MESH_MARK.pointed;
  return out;
}

export class MeshService {
  readonly #deps: MeshServiceDeps;
  /** サイトの世代(開閉・ログイン状態の喪失で進める)。 */
  #generation = 0;
  #runGeneration = 0;
  #run: MeshRunPort | null = null;
  #runId: string | null = null;
  #abort: AbortController | null = null;
  #view: MeshViewPort | null = null;
  #reader: MeshReaderView | null = null;
  #lastProbe: MeshRunProbe | null = null;
  /** 層に出している作業 ID(onBuilt で先に出したとき GLB を読み直さない)。 */
  #shownWork: string | null = null;

  readonly phase = signal<MeshPhase>('idle');
  readonly failure = signal<ResultError | null>(null);
  readonly progress = signal<MeshRunProgress | null>(null);
  /** 実行の段階の予定(mesh:prepare の戻り)。 */
  readonly runPlan = signal<readonly MeshPlanItem[] | null>(null);
  readonly result = signal<MeshResultView | null>(null);
  /** 面ごとの削ったか(0/1)。 */
  readonly deleted = signal<Uint8Array>(new Uint8Array(0));
  /** 元に戻す履歴(削った面の番号の列の積み)。 */
  readonly history = signal<readonly (readonly number[])[]>([]);
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly markVisible = signal<Readonly<Record<MeshMarkKind, boolean>>>(MESH_MARK_ALL_ON);
  readonly display = signal<MeshDisplay>('overlay');
  readonly items = signal<readonly MeshListItem[]>([]);
  readonly op = signal<MeshOp | null>(null);
  readonly opError = signal<ResultError | null>(null);
  /** 見比べの画面で出しているパノラマ(閉じていれば null)。 */
  readonly comparing = signal<number | null>(null);
  /** 面の選択のモード。 */
  readonly selecting = signal(false);
  /** ライブラリの追加ダイアログへ渡すファイル。 */
  readonly libraryFile = signal<File | null>(null);

  readonly status = computed(() => this.#deps.status());
  readonly conditions = computed<MeshConditions>(() => this.#deps.settings.settings().mesh);
  readonly running = computed(() => RUNNING_PHASES.includes(this.phase()));
  readonly meshUsable = computed(() => this.status()?.mesh.meshing.usable === true);
  readonly plan = computed(() => {
    const p = this.runPlan();
    return p === null ? previewPlan(this.status(), this.conditions().holeFill) : { plan: [...p], mask: previewPlan(this.status(), this.conditions().holeFill).mask };
  });
  readonly faceCount = computed(() => this.result()?.marks.length ?? 0);
  readonly deletedCount = computed(() => deletedList(this.deleted()).length);
  readonly dirty = computed(() => {
    const r = this.result();
    return r !== null && (r.resultId === null || this.deletedCount() > 0);
  });
  /** 種類ごとの印の数(削った面を除く。入切に依らない)。 */
  readonly markCounts = computed(() => {
    const r = this.result();
    return r === null ? { far: 0, filled: 0, suspect: 0, pointed: 0 } : markCounts(r.marks, this.deleted());
  });
  readonly kind = computed<MeshSectionKind>(() => {
    if (this.running()) return 'running';
    if (this.result() !== null) return 'done';
    if (this.phase() === 'failed') return 'failed';
    const s = this.status();
    const hasList = this.items().length > 0;
    if (s === null || !s.installed || s.mesh.reasons.includes('notInstalled')) return hasList ? 'listOnly' : 'hidden';
    if (s.mesh.reasons.includes('probing')) return 'probing';
    if (!s.mesh.meshing.usable) return 'unusable';
    return 'usable';
  });
  readonly runBlock = computed<MeshRunBlock>(() => {
    if (this.running()) return 'running';
    if (this.op() !== null) return 'op';
    const s = this.status();
    if (s === null || s.mesh.reasons.includes('probing')) return 'probing';
    if (this.#deps.site.handle() === null) return 'noSite';
    if (this.#range() === null) return 'noCrop';
    if (this.#deps.tiledActive?.() === true) return 'tiled';
    if (s.running !== null && s.running !== 'mesh') return 'busy';
    return null;
  });
  readonly canRun = computed(() => this.meshUsable() && this.runBlock() === null);
  readonly editable = computed(() => !this.running());
  /** 結果の操作の可否(機能設計 §16.8.7)。見比べとやり直しは推論の部品が使えるときだけ。 */
  readonly ops = computed(() => {
    const has = this.result() !== null;
    const free = has && this.op() === null && !this.running();
    const usable = this.meshUsable();
    return { compare: free && usable, rerun: free && usable, save: free, register: free, ply: free, close: free, deleteFaces: free, undo: free && this.history().length > 0 };
  });
  readonly listOpenable = computed(() => !this.running() && this.op() === null);

  constructor(deps: MeshServiceDeps) {
    this.#deps = deps;
    deps.bridge.onMeshProgress((p) => {
      if (this.#run !== null && p.runId === this.#runId) this.#run.onBuildProgress(p);
    });
  }

  /** 点群の表示ができた(閉じたら null)。 */
  attachReader(view: MeshReaderView | null): void {
    this.#reader = view;
  }

  /** 3D 表示ができた(閉じたら null)。出している結果があれば描き直す。 */
  attachView(view: MeshViewPort | null): void {
    this.#view?.clear();
    this.#view = view;
    const r = this.result();
    if (view !== null && r !== null) void view.show({ ...this.drawState(r), glb: r.glb });
  }

  drawState(r: MeshResultView): MeshDrawState {
    const used = new Set(r.panoramas.filter((p) => p.uses.membrane.state === 'used').map((p) => p.imageId));
    return {
      box: r.box,
      marks: r.marks,
      deleted: this.deleted(),
      selected: this.selected(),
      markVisible: this.markVisible(),
      display: this.display(),
      opacity: this.conditions().opacity,
      panoramas: r.panoramas.map((p) => ({ imageId: p.imageId, position: p.position, used: used.has(p.imageId) })),
    };
  }

  #update(): void {
    const r = this.result();
    if (r !== null) this.#view?.update(this.drawState(r));
  }

  // ---- 条件 ----

  /** 条件を変える。実行の間・範囲の外は受けず偽。 */
  setConditions(patch: Partial<MeshConditions>): boolean {
    if (!this.editable()) return false;
    const next = checkMeshConditions({ ...this.conditions(), ...patch });
    if (next === null) return false;
    void this.#deps.settings.patch({ mesh: patch });
    if (patch.opacity !== undefined) queueMicrotask(() => this.#update());
    return true;
  }

  setDisplay(display: MeshDisplay): void {
    this.display.set(display);
    this.#update();
  }

  setMarkVisible(kind: MeshMarkKind, on: boolean): void {
    this.markVisible.set({ ...this.markVisible(), [kind]: on });
    this.#update();
  }

  // ---- サイトとログイン ----

  /** 開いているサイトが変わった(閉じたら null): 実行を取り消し、結果を捨て、一覧を読む。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#abandon();
    this.items.set([]);
    if (handle === null) return;
    const generation = this.#generation;
    const r = await this.#deps.bridge.meshList(handle);
    if (generation !== this.#generation || !r.ok) return;
    this.items.set(sortList(r.value.items));
  }

  /** ログイン済みでなくなれば実行を取り消し、結果を捨てる(確かめない)。 */
  authChanged(auth: AuthView | null): void {
    if (auth?.state === 'loggedIn') return;
    if (this.#run !== null || this.result() !== null) this.#abandon();
  }

  #abandon(): void {
    this.#generation++;
    const run = this.#run;
    if (run !== null) void run.cancel();
    this.#clearRun();
    this.#clearResult();
    this.phase.set('idle');
    this.failure.set(null);
  }

  #clearResult(): void {
    this.result.set(null);
    this.#shownWork = null;
    this.deleted.set(new Uint8Array(0));
    this.history.set([]);
    this.selected.set(new Set());
    this.markVisible.set(MESH_MARK_ALL_ON);
    this.comparing.set(null);
    this.selecting.set(false);
    this.#view?.clear();
  }

  #clearRun(): void {
    this.#run = null;
    this.#runId = null;
    this.#abort?.abort();
    this.#abort = null;
    this.progress.set(null);
    this.runPlan.set(null);
  }

  // ---- 未保存(UnsavedGuardService の口) ----

  /** 保存していない結果(削った面を含む)の数(0 か 1)。 */
  unsavedCount(): number {
    return this.dirty() ? 1 : 0;
  }

  /** 確かめずに捨てる(未保存の確認の確定・ログアウト)。 */
  async discardUnsaved(): Promise<void> {
    const r = this.result();
    if (r === null) return;
    this.#clearResult();
    await this.#deps.bridge.meshDiscard(r.workId).catch(() => undefined);
  }

  // ---- 実行 ----

  /** 今の範囲(依存の range、無ければクロップの箱)。 */
  #range(): MeshRange | null {
    if (this.#deps.range !== undefined) return this.#deps.range();
    const box = this.#deps.crop();
    return box === null ? null : { box };
  }

  /** この範囲をメッシュ化(クロップの箱か、閾値以下の階の全体)。出している結果は確かめの後に捨てる。 */
  async run(): Promise<void> {
    if (!this.canRun()) return;
    const range = this.#range();
    if (range === null) return;
    const ids = this.#deps.site.datasets().filter((d) => d.visible).map((d) => d.id);
    if (!(await this.#leaveResult())) return;
    await this.#start(range.box, ids, range.floorId === undefined ? undefined : { kind: 'floor', floorId: range.floorId });
  }

  /** やり直す: 結果の箱・データセットで今の条件で作り直す(クロップを切っていても。main は出している作業の箱と照らす)。人が削った面は引き継がない。 */
  async rerun(): Promise<void> {
    const r = this.result();
    if (r === null || !this.ops().rerun) return;
    if (this.dirty() && !(await this.#deps.confirmDiscard())) return;
    const present = new Set(this.#deps.site.datasets().map((d) => d.id));
    const ids = r.datasets.filter((id) => present.has(id));
    this.#clearResult();
    if (ids.length === 0) {
      this.phase.set('failed');
      this.failure.set({ kind: 'mesh', reason: 'datasetNotReady' });
      return;
    }
    await this.#start(r.box, ids, { kind: 'result', workId: r.workId });
  }

  /** 出している結果を捨ててよいかを確かめて捨てる。偽なら何もしない。 */
  async #leaveResult(): Promise<boolean> {
    const r = this.result();
    if (r === null) return true;
    if (this.dirty() && !(await this.#deps.confirmDiscard())) return false;
    this.#clearResult();
    await this.#deps.bridge.meshDiscard(r.workId).catch(() => undefined);
    return true;
  }

  async #start(box: CropBox, datasetIds: readonly number[], origin?: MeshPrepareRange): Promise<void> {
    const handle = this.#deps.site.handle();
    if (handle === null) return;
    const generation = this.#generation;
    const ids = new Set(datasetIds);
    const sources = this.#deps.site.volumeSources().filter((s) => ids.has(s.id));
    const frame = frameOfBox(box);
    const boxL = boxInLocal(box);
    const range = expandBox(boxL);
    const conditions = this.conditions();
    this.failure.set(null);
    this.phase.set('planning');
    const abort = new AbortController();
    this.#abort = abort;
    const fail = (error: ResultError): void => {
      if (generation !== this.#generation) return;
      this.#clearRun();
      this.phase.set('failed');
      this.failure.set(error);
    };
    // 階層の段階(見積もり)。
    let planned: PlannedNode[];
    try {
      const filter: NodeFilter = (siteBox: Box3) => {
        const f = boxFraction(frame, range, siteBox);
        return f > 0 ? f : null;
      };
      planned = await this.#deps.planNodes(sources, filter, abort.signal, this.#reader);
    } catch {
      if (abort.signal.aborted || generation !== this.#generation) return;
      fail({ kind: 'mesh', reason: 'cloudUnreadable' });
      return;
    }
    if (generation !== this.#generation || abort.signal.aborted) return;
    const estimate = Math.round(planned.reduce((sum, n) => sum + n.plan.points * n.fraction, 0));
    if (estimate > MESH_LIMITS.estimateMax) {
      fail({ kind: 'mesh', reason: 'tooManyPoints' });
      return;
    }
    this.phase.set('preparing');
    const prepared = await this.#deps.bridge.meshPrepare({ handle, box, datasets: [...ids], conditions, estimate, ...(origin === undefined ? {} : { range: origin }) });
    if (generation !== this.#generation || abort.signal.aborted) {
      if (prepared.ok) void this.#deps.bridge.meshCancel(prepared.value.runId);
      return;
    }
    if (!prepared.ok) {
      fail(prepared.error);
      return;
    }
    const { runId, panoramas, plan } = prepared.value;
    this.runPlan.set(plan);
    this.#runId = runId;
    let run: MeshRunPort | null = null;
    const ranAt = this.#deps.now().toISOString();
    run = this.#deps.createRun({
      changed: () => {
        if (run !== null && this.#run === run) this.progress.set(run.progress());
      },
      onBuilt: async (built) => {
        const view = this.#view;
        if (view === null || generation !== this.#generation) return;
        this.deleted.set(new Uint8Array(built.marks.length));
        this.selected.set(new Set());
        const draw: MeshDrawState = {
          box,
          marks: built.marks,
          deleted: this.deleted(),
          selected: new Set(),
          markVisible: this.markVisible(),
          display: this.display(),
          opacity: conditions.opacity,
          panoramas: built.panoramas.map((p) => ({ imageId: p.imageId, position: p.position, used: p.uses.membrane.state === 'used' })),
        };
        await view.show({ ...draw, glb: built.glb });
        this.#shownWork = runId;
      },
      renderFaces: async (position) => {
        const view = this.#view;
        if (view === null) throw new Error('3D 表示がありません');
        return view.renderFaces(position, this.deleted());
      },
    }, this.#reader);
    this.#run = run;
    this.phase.set('running');
    this.progress.set(run.progress());
    const outcome = await run.start({
      runId,
      generation: ++this.#runGeneration,
      frame,
      box: boxL,
      range,
      voxel: { size: conditions.voxelSize, origin: [0, 0, 0] },
      panoramas,
      plan,
      sources,
      planned,
      estimate,
      depthPointsMax: this.#deps.depthPointsMax(),
    });
    this.#lastProbe = this.#probeOf(run);
    if (this.#run !== run || generation !== this.#generation) return;
    this.#finish(outcome, { box, datasets: [...ids], conditions, ranAt, workId: runId });
  }

  #finish(outcome: MeshRunOutcome, ctx: { box: CropBox; datasets: number[]; conditions: MeshConditions; ranAt: string; workId: string }): void {
    if (outcome.kind === 'cancelled') {
      this.#clearRun();
      this.phase.set('idle');
      return;
    }
    if (outcome.kind === 'failed') {
      this.#clearRun();
      this.phase.set('failed');
      this.failure.set(outcome.error);
      return;
    }
    // submitted は buildPort を差し替えたタイル化メッシュだけが返す(この節の実行は差し替えない)。
    if (outcome.kind === 'submitted') return;
    const { built, pointed } = outcome;
    const items: MeshPointedRecord[] = pointed.items.map((i: MeshPointedRunItem) => ({ id: i.id, imageId: i.imageId, face: i.face, box: i.box, text: i.text }));
    const view: MeshResultView = {
      workId: ctx.workId,
      resultId: null,
      name: null,
      box: ctx.box,
      datasets: ctx.datasets,
      panoramas: built.panoramas,
      stats: built.stats,
      conditions: { ...ctx.conditions, depthUsed: built.depth.value, depthAuto: built.depth.auto },
      ranAt: ctx.ranAt,
      variant: this.status()?.mesh.variant ?? 'gpu',
      datasetNames: ctx.datasets.map((id) => this.#deps.site.datasets().find((d) => d.id === id)?.label ?? String(id)),
      form: this.status()?.form ?? null,
      glb: built.glb,
      marks: withPointed(built.marks, pointed.faces),
      distances: built.distances,
      pointedItems: items,
      pointedFaces: pointed.faces,
    };
    this.#clearRun();
    this.phase.set('idle');
    this.#setResult(view);
  }

  #setResult(view: MeshResultView): void {
    this.deleted.set(new Uint8Array(view.marks.length));
    this.history.set([]);
    this.selected.set(new Set());
    this.result.set(view);
    if (this.#shownWork === view.workId) this.#view?.update(this.drawState(view));
    else void this.#view?.show({ ...this.drawState(view), glb: view.glb });
    this.#shownWork = view.workId;
  }

  /** 取り消す(準備・実行中だけ)。 */
  async cancel(): Promise<void> {
    if (!this.running()) return;
    const run = this.#run;
    if (run === null) {
      // 階層の段階・準備の途中。
      this.#generation++;
      const runId = this.#runId;
      this.#clearRun();
      this.phase.set('idle');
      if (runId !== null) await this.#deps.bridge.meshCancel(runId);
      return;
    }
    this.phase.set('cancelling');
    await run.cancel();
  }

  // ---- 面の選択と削除 ----

  /** 面を選ぶ(replace は置き換え、add は足す、remove は外す)。 */
  selectFaces(faces: readonly number[], mode: 'replace' | 'add' | 'remove' = 'replace'): void {
    if (this.result() === null) return;
    const next = mode === 'replace' ? new Set<number>() : new Set(this.selected());
    const deleted = this.deleted();
    for (const f of faces) {
      if (f >= deleted.length || deleted[f] !== 0) continue;
      if (mode === 'remove') next.delete(f);
      else next.add(f);
    }
    this.selected.set(next);
    this.#update();
  }

  /** その種類の印の面をすべて選ぶ。 */
  selectMark(kind: MeshMarkKind): void {
    const r = this.result();
    if (r === null) return;
    const bit = MESH_MARK[kind];
    const faces: number[] = [];
    for (let f = 0; f < r.marks.length; f++) if ((r.marks[f]! & bit) !== 0) faces.push(f);
    this.selectFaces(faces, 'replace');
  }

  clearSelection(): void {
    this.selected.set(new Set());
    this.#update();
  }

  /** 面を削る(選んだ面か渡した面)。番号の列を履歴に積む。 */
  deleteFaces(faces: readonly number[] = [...this.selected()]): void {
    if (!this.ops().deleteFaces) return;
    const deleted = this.deleted().slice();
    const done: number[] = [];
    for (const f of [...new Set(faces)].sort((a, b) => a - b)) {
      if (f < deleted.length && deleted[f] === 0) {
        deleted[f] = 1;
        done.push(f);
      }
    }
    if (done.length === 0) return;
    this.deleted.set(deleted);
    this.history.set([...this.history(), done]);
    this.selected.set(new Set());
    this.#update();
  }

  /** 最後に削った列を戻す(履歴が空なら何もしない)。 */
  undo(): void {
    const h = this.history();
    if (h.length === 0) return;
    const last = h[h.length - 1]!;
    const deleted = this.deleted().slice();
    for (const f of last) deleted[f] = 0;
    this.deleted.set(deleted);
    this.history.set(h.slice(0, -1));
    this.#update();
  }

  // ---- 結果の操作 ----

  /** 閉じる(保存していない結果・削った面があれば確かめる)。 */
  async close(): Promise<void> {
    if (this.result() === null) {
      this.phase.set('idle');
      this.failure.set(null);
      return;
    }
    await this.#leaveResult();
  }

  /** 保存した結果を開く。 */
  async open(resultId: string): Promise<void> {
    const handle = this.#deps.site.handle();
    if (handle === null || !this.listOpenable()) return;
    if (!(await this.#leaveResult())) return;
    const generation = this.#generation;
    this.op.set('loading');
    this.opError.set(null);
    const r = await this.#deps.bridge.meshLoad(handle, resultId);
    this.op.set(null);
    if (generation !== this.#generation) return;
    if (!r.ok) {
      this.opError.set(r.error);
      return;
    }
    const { record, workId, glb, marks, distances, pointed } = r.value;
    this.phase.set('idle');
    this.failure.set(null);
    this.#setResult({
      workId,
      resultId,
      name: record.name,
      box: record.box,
      datasets: record.datasets.map((d) => d.id),
      panoramas: record.panoramas,
      stats: record.stats,
      conditions: record.conditions,
      ranAt: record.ranAt,
      variant: record.inference.variant,
      datasetNames: record.datasets.map((d) => d.name),
      form: record.inference.form,
      glb,
      marks,
      distances,
      pointedItems: record.pointed,
      pointedFaces: pointed,
    });
  }

  /** 既定の名前(開いた結果の名前、無ければ日時)。 */
  suggestedName(): string {
    return this.result()?.name ?? this.#deps.defaultName(this.#deps.now());
  }

  /** 保存する。同じ名前があれば上書きを確かめる。成功なら作り直した結果に替え、削った面と履歴を空にする。 */
  async save(name: string): Promise<boolean> {
    const r = this.result();
    const handle = this.#deps.site.handle();
    if (r === null || handle === null || !this.ops().save) return false;
    const generation = this.#generation;
    this.op.set('saving');
    this.opError.set(null);
    try {
      const request = { handle, workId: r.workId, name, deleted: deletedList(this.deleted()), pointed: r.pointedFaces, overwrite: false };
      let saved = await this.#deps.bridge.meshSave(request);
      if (saved.ok && saved.value.state === 'nameTaken') {
        if (!(await this.#deps.confirmOverwrite(name))) return false;
        saved = await this.#deps.bridge.meshSave({ ...request, overwrite: true });
      }
      if (generation !== this.#generation || this.result() !== r) return false;
      if (!saved.ok) {
        this.opError.set(saved.error);
        return false;
      }
      const v = saved.value;
      if (v.state !== 'saved') return false;
      const record = v.record;
      // 削った面を除いて作り直した GLB に替える(読み直す)。
      this.#shownWork = null;
      this.#setResult({
        ...r,
        resultId: v.resultId,
        name: record.name,
        stats: record.stats,
        datasetNames: record.datasets.map((d) => d.name),
        form: record.inference.form,
        glb: v.glb,
        marks: v.marks,
        distances: v.distances,
        pointedItems: record.pointed,
        pointedFaces: v.pointed,
      });
      const row: MeshListItem = { id: v.resultId, name: record.name, faces: v.marks.length, savedAt: record.savedAt, readable: true };
      this.items.set(sortList([row, ...this.items().filter((i) => i.id !== v.resultId && i.id !== r.resultId)]));
      return true;
    } finally {
      this.op.set(null);
    }
  }

  /** 一覧へ保存した行を足す(同じ ID の行は置き換える)。タイル化の保存(mesh-tiled.service.ts)が使う。 */
  putItem(row: MeshListItem): void {
    this.items.set(sortList([row, ...this.items().filter((i) => i.id !== row.id)]));
  }

  /** ライブラリへ登録: 今の結果の GLB(削った面を除く)でアイテムの追加ダイアログを開く。 */
  async register(): Promise<void> {
    const r = this.result();
    if (r === null || !this.ops().register) return;
    this.op.set('registering');
    this.opError.set(null);
    const glb = await this.#deps.bridge.meshGlb(r.workId, deletedList(this.deleted()));
    this.op.set(null);
    if (this.result() !== r) return;
    if (!glb.ok) {
      this.opError.set(glb.error);
      return;
    }
    const bytes = glb.value;
    this.libraryFile.set(new File([bytes as Uint8Array<ArrayBuffer>], `${this.suggestedName()}.glb`, { type: 'model/gltf-binary' }));
  }

  /** PLY に書き出す(main が保存のダイアログを出す)。 */
  async exportPly(): Promise<boolean> {
    const r = this.result();
    if (r === null || !this.ops().ply) return false;
    this.op.set('exporting');
    this.opError.set(null);
    const w = await this.#deps.bridge.meshExportPly(r.workId, deletedList(this.deleted()), `${this.suggestedName()}.ply`);
    this.op.set(null);
    if (!w.ok) {
      this.opError.set(w.error);
      return false;
    }
    return w.value.written;
  }

  /** 保存した結果を消す(確認の後)。開いている結果を消したら閉じる。 */
  async remove(resultId: string): Promise<void> {
    const handle = this.#deps.site.handle();
    const item = this.items().find((i) => i.id === resultId);
    if (handle === null || item === undefined || !this.listOpenable()) return;
    if (!(await this.#deps.confirmDelete(item.name))) return;
    this.op.set('deleting');
    this.opError.set(null);
    const r = await this.#deps.bridge.meshDelete(handle, resultId);
    this.op.set(null);
    if (!r.ok) {
      this.opError.set(r.error);
      return;
    }
    this.items.set(this.items().filter((i) => i.id !== resultId));
    const open = this.result();
    if (open !== null && open.resultId === resultId) {
      this.#clearResult();
      await this.#deps.bridge.meshDiscard(open.workId).catch(() => undefined);
    }
  }

  // ---- 見比べ ----

  /** 見比べの画面を開く(パノラマを指さなければ膜の判定に使った最初のもの)。 */
  openCompare(imageId: number | null = null): void {
    const r = this.result();
    if (r === null || !this.ops().compare) return;
    const first = r.panoramas.find((p) => p.uses.membrane.state === 'used') ?? r.panoramas[0];
    const id = imageId ?? first?.imageId ?? null;
    if (id !== null && r.panoramas.some((p) => p.imageId === id)) this.comparing.set(id);
  }

  closeCompare(): void {
    this.comparing.set(null);
  }

  setSelecting(on: boolean): void {
    this.selecting.set(on && this.result() !== null);
  }

  // ---- 試験の口 ----

  #probeOf(run: MeshRunPort): MeshRunProbe {
    const p = run.probe();
    return { state: p.state, stage: p.stage, readPoints: p.readPoints, representatives: p.representatives, plan: p.plan.map((i) => ({ stage: i.stage, state: i.state, ...(i.reason === undefined ? {} : { reason: i.reason }) })) };
  }

  /** meshRun() の値(実行が無く前の実行も無ければ null)。 */
  probe(): MeshRunProbe | null {
    const run = this.#run;
    return run === null ? this.#lastProbe : this.#probeOf(run);
  }

  /** meshLayer() の値(結果を出していなければ null)。 */
  layerProbe(): MeshLayerProbe | null {
    const r = this.result();
    if (r === null) return null;
    return { faces: r.marks.length - this.deletedCount(), marks: this.markCounts() };
  }
}
