// 体積の計測の状態機械(詳細設計 §11.6・機能設計 §10.4.6)・記録の口・体積の worker の生成と立て直し。状態は signal。
// 計算ごとに世代と AbortController を持ち、取り消し・失敗では worker を terminate して次の計算で作り直す(持たせた点を確実に捨てるため)。
import { computed, signal } from '@angular/core';
import type { AffineMatrix12, SiteVantageBridge, VolumeCeiling, VolumeConditions, VolumeListItem, VolumeRecordInput, VolumeVertex } from '../../shared/bridge-api.ts';
import type { Box3 } from '../../shared/node-box.ts';
import type { ErrorKind, Result } from '../../shared/result.ts';
import type { VolumeProbe } from '../../shared/test-probe.ts';
import type { NodeLoader, VolumeDrawnNode } from '../view/cloud-view.ts';
import type { DecodedNode, NodeDecodeInput } from '../view/node-decode.ts';
import { EMPTY_EDITOR, addVertex, closePolygon, commitDrag, previewInsert, previewMove, provisionalHeight, removeVertex, selectVertex, undoVertex, type DragPreview, type EditorState } from '../view/polygon-editor.ts';
import type { BaseCondition, Ceiling } from '../volume/base-surface.ts';
import { bounds, translate, type PolygonIssue, type Vec2 } from '../volume/polygon.ts';
import { DEFAULT_CELL_SIZE, MAX_CELLS, MAX_HELD_BYTES, STAGE_WEIGHTS } from '../volume/volume-constants.ts';
import { cellCount, computeOrigin, gridSpec } from '../volume/volume-grid.ts';
import type { VolumeRequest, VolumeResponse, VolumeResultMessage } from '../volume/volume-protocol.ts';
import { VolumeReader, type BudgetPort, type NodeBytes, type ReadPlan, type ReaderProgress, type VolumeSource } from '../volume/volume-reader.ts';

export type VolumeMode = 'idle' | 'draw' | 'edit' | 'calc' | 'done' | 'fail';

/** 計算の条件(機能設計 §10.4.2)。数値はサイト座標の高さ・m。未入力は null。 */
export interface ConditionState {
  readonly base: 'surface' | 'horizontal';
  readonly horizontal: 'lowest' | 'value';
  readonly horizontalValue: number | null;
  readonly cellSize: number;
  readonly ceilingOn: boolean;
  readonly ceilingRef: 'base' | 'site';
  readonly ceilingValue: number | null;
}

/** 既定は計測を始めるたびに当て、設定に保存しない。 */
export const DEFAULT_CONDITIONS: ConditionState = { base: 'surface', horizontal: 'lowest', horizontalValue: null, cellSize: DEFAULT_CELL_SIZE, ceilingOn: false, ceilingRef: 'base', ceilingValue: null };

export type FailureReason = 'noPoints' | 'vertexNoPoints' | 'tooLarge' | 'read' | 'compute';

export interface VolumeFailure {
  readonly reason: FailureReason;
  /** 読み込みの失敗の種別。 */
  readonly kind?: ErrorKind;
  /** 近くに点の無い頂点。 */
  readonly vertex?: number;
  /** 計算し直す操作を出す。 */
  readonly retry: boolean;
}

/** 結果(計算した・開いた記録)。 */
export interface VolumeOutcome {
  readonly record: VolumeRecordInput;
  readonly top: Float32Array;
  readonly filled: Uint8Array;
}

export interface VolumeProgress {
  readonly stage: 'hierarchy' | 'points' | 'compute';
  /** 全体の割合(0〜1。段階を 1 : 8 : 1 で並べる)。 */
  readonly fraction: number;
  /** 段階の中の何番目か(1〜3)。 */
  readonly step: number;
  readonly points: number;
}

export type VolumeConfirm =
  | { readonly kind: 'discard' }
  | { readonly kind: 'overwrite'; readonly name: string }
  | { readonly kind: 'delete'; readonly name: string };

/** 体積の worker の口。 */
export type VolumeWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

/** 計測が使うビューの口(SiteViewController と CloudView)。 */
export interface VolumeViewPort {
  beginMeasure(): void;
  endMeasure(): void;
  setPlan(on: boolean): void;
  fitPlan(rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null): void;
  volumeDrawnNodes(): VolumeDrawnNode[];
  readonly loadBudget: BudgetPort;
  retainedPositions(dataset: number, name: string): Float32Array | null;
}

export interface VolumeSitePort {
  readonly handle: number | null;
  readonly nodeLoader: Pick<NodeLoader, 'loadProxy'>;
  volumeSources(): VolumeSource[];
  volumeReady(): boolean;
  bounds(): Box3 | null;
  readNodeBytes(dataset: number, name: string, plan: ReadPlan, signal: AbortSignal): Promise<Result<NodeBytes>>;
  setSiteListener(listener: () => void): void;
}

export interface VolumeServiceDeps {
  readonly api: Pick<SiteVantageBridge, 'volumeList' | 'volumeLoad' | 'volumeSave' | 'volumeDelete'>;
  readonly site: VolumeSitePort;
  decode(input: NodeDecodeInput, signal: AbortSignal): Promise<Result<DecodedNode>>;
  createWorker(): VolumeWorkerPort;
  now(): Date;
  /** 既定の記録の名前(「計測 YYYY-MM-DD hh:mm」)。 */
  defaultName(at: Date): string;
  /** 試験で差し替える(既定は setTimeout)。 */
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  /** 持つ点の上限(試験で差し替える)。 */
  readonly maxBytes?: number;
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

/** 画面の条件を記録の条件へ。 */
export function recordConditions(c: ConditionState): VolumeConditions {
  const ceiling: VolumeCeiling = !c.ceilingOn || c.ceilingValue === null ? null : c.ceilingRef === 'base' ? { ref: 'base', height: c.ceilingValue } : { ref: 'site', z: c.ceilingValue };
  return { base: c.base, height: c.base === 'horizontal' && c.horizontal === 'value' ? c.horizontalValue : null, cellSize: c.cellSize, ceiling };
}

/** 記録の条件を画面の条件へ。 */
export function conditionState(c: VolumeConditions): ConditionState {
  return {
    base: c.base,
    horizontal: c.height === null ? 'lowest' : 'value',
    horizontalValue: c.height,
    cellSize: c.cellSize,
    ceilingOn: c.ceiling !== null,
    ceilingRef: c.ceiling?.ref ?? 'base',
    ceilingValue: c.ceiling === null ? null : c.ceiling.ref === 'base' ? c.ceiling.height : c.ceiling.z,
  };
}

/** 読む前に決まる上限の高さ(サイト座標。§11.4)。サイトの座標の高さ、または数値の水平面と底面からの上限のときだけ。 */
export function ceilingBeforeRead(c: VolumeConditions): number | null {
  if (c.ceiling === null) return null;
  if (c.ceiling.ref === 'site') return c.ceiling.z;
  return c.base === 'horizontal' && c.height !== null ? c.height + c.ceiling.height : null;
}

/** 全体の進み具合(機能設計 §10.8): 3 つの段階を 1 : 8 : 1 の重みで並べる。 */
export function overallFraction(stage: VolumeProgress['stage'], part: number): number {
  const total = STAGE_WEIGHTS[0] + STAGE_WEIGHTS[1] + STAGE_WEIGHTS[2];
  const before = stage === 'hierarchy' ? 0 : stage === 'points' ? STAGE_WEIGHTS[0] : STAGE_WEIGHTS[0] + STAGE_WEIGHTS[1];
  const weight = STAGE_WEIGHTS[stage === 'hierarchy' ? 0 : stage === 'points' ? 1 : 2];
  return (before + weight * Math.min(1, Math.max(0, part))) / total;
}

interface Run {
  readonly generation: number;
  readonly abort: AbortController;
  readonly acks: Map<number, (ok: boolean) => void>;
  finish: ((m: VolumeResultMessage | null) => void) | null;
  /** 格子の行の数(計算の段階の進み具合の分母)。 */
  readonly rows: number;
}

export class VolumeService {
  readonly #deps: VolumeServiceDeps;
  #view: VolumeViewPort | null = null;
  #worker: VolumeWorkerPort | null = null;
  #generation = 0;
  #run: Run | null = null;
  /** サイトの世代(一覧の応答を古いサイトで捨てる)。 */
  #siteGeneration = 0;
  #dragBase: EditorState | null = null;
  #dragPreview: DragPreview | null = null;
  #confirmResolve: ((ok: boolean) => void) | null = null;

  readonly mode = signal<VolumeMode>('idle');
  readonly editor = signal<EditorState>(EMPTY_EDITOR);
  /** 頂点ごとの仮の高さ(サイト座標。点が近くに無ければ null)。 */
  readonly provisional = signal<readonly (number | null)[]>([]);
  readonly conditions = signal<ConditionState>(DEFAULT_CONDITIONS);
  readonly result = signal<VolumeOutcome | null>(null);
  readonly failure = signal<VolumeFailure | null>(null);
  readonly progress = signal<VolumeProgress | null>(null);
  /** 操作を受け付けなかった理由(次の操作で消す)。 */
  readonly rejected = signal<PolygonIssue | null>(null);
  /** ドラッグの間の仮の形が受け付けられない。 */
  readonly dragInvalid = signal(false);
  readonly plan = signal(true);
  readonly showOverlay = signal(true);
  /** 保存していない結果がある(最後に計算か保存か開いた後に保存していない結果)。 */
  readonly unsaved = signal(false);
  /** 開いた・保存した記録の名前(保存の既定の名前)。 */
  readonly recordName = signal<string | null>(null);
  readonly records = signal<readonly VolumeListItem[]>([]);
  readonly listReset = signal(false);
  readonly listError = signal<ErrorKind | null>(null);
  /** 保存の名前の入力(開いているときだけ)。 */
  readonly saving = signal<{ readonly name: string } | null>(null);
  readonly saveError = signal<ErrorKind | null>(null);
  /** 新しく保存した記録(プロジェクトエクスプローラーの取り込み。詳細設計 §63.6)。上書きの保存も同じ ID で置く。 */
  readonly created = signal<{ readonly id: string; readonly name: string; readonly seq: number } | null>(null);
  readonly confirm = signal<VolumeConfirm | null>(null);
  /** 頂点の右クリックのメニュー(画面の位置)。 */
  readonly menu = signal<{ readonly index: number; readonly x: number; readonly y: number } | null>(null);
  readonly measuring = computed(() => this.mode() !== 'idle');
  readonly editable = computed(() => this.mode() !== 'idle' && this.mode() !== 'calc');

  constructor(deps: VolumeServiceDeps) {
    this.#deps = deps;
    deps.site.setSiteListener(() => this.#siteChanged());
  }

  attachView(view: VolumeViewPort): void {
    this.#view = view;
  }

  detachView(): void {
    this.#view = null;
  }

  // ---- 計測の始めと終わり ----

  start(): void {
    if (this.mode() !== 'idle' || this.#deps.site.handle === null) return;
    this.#resetMeasure();
    this.mode.set('draw');
    this.plan.set(true);
    this.#view?.beginMeasure();
  }

  /** 終える(保存していない結果があれば捨ててよいかを確かめる)。終えたら真。 */
  async finish(): Promise<boolean> {
    if (this.mode() === 'idle') return true;
    if (this.mode() === 'calc') this.cancel();
    if (this.unsaved() && !(await this.#ask({ kind: 'discard' }))) return false;
    this.#end();
    return true;
  }

  #end(): void {
    this.#stopRun();
    this.#resetMeasure();
    this.mode.set('idle');
    this.#view?.endMeasure();
  }

  #resetMeasure(): void {
    this.editor.set(EMPTY_EDITOR);
    this.provisional.set([]);
    this.conditions.set(DEFAULT_CONDITIONS);
    this.result.set(null);
    this.failure.set(null);
    this.progress.set(null);
    this.rejected.set(null);
    this.dragInvalid.set(false);
    this.unsaved.set(false);
    this.recordName.set(null);
    this.saving.set(null);
    this.saveError.set(null);
    this.menu.set(null);
    this.showOverlay.set(true);
    this.#dragBase = null;
    this.#dragPreview = null;
  }

  /** サイトを閉じた・開き直した: 取り消してから確認なしに計測していないへ戻す(§11.6)。 */
  #siteChanged(): void {
    this.#siteGeneration++;
    this.records.set([]);
    this.listReset.set(false);
    this.listError.set(null);
    this.#answer(false);
    if (this.mode() !== 'idle') this.#end();
  }

  setPlan(on: boolean): void {
    if (this.mode() === 'idle') return;
    this.plan.set(on);
    this.#view?.setPlan(on);
  }

  // ---- ポリゴンの操作 ----

  #note(issue: PolygonIssue | null): void {
    this.rejected.set(issue);
    this.menu.set(null);
  }

  #setEditor(state: EditorState): void {
    const before = this.editor();
    this.editor.set(state);
    // 頂点の並びが変わった分だけ仮の高さを求め直す。
    const nodes = this.#view?.volumeDrawnNodes() ?? [];
    const old = this.provisional();
    this.provisional.set(state.vertices.map((v, i) => (before.vertices[i] === v ? (old[i] ?? null) : provisionalHeight(nodes, v[0], v[1]))));
  }

  /** ポリゴンか条件を変えた: 結果と重ね表示を捨て、閉じた(結果なし)へ戻す。 */
  #invalidate(): void {
    if (this.mode() === 'done' || this.mode() === 'fail') {
      this.result.set(null);
      this.failure.set(null);
      this.unsaved.set(false);
      this.mode.set(this.editor().closed ? 'edit' : 'draw');
    }
  }

  add(p: Vec2): void {
    if (this.mode() !== 'draw') return;
    const r = addVertex(this.editor(), p);
    this.#note(r.ok ? null : r.reason);
    if (r.ok) this.#setEditor(r.state);
  }

  close(): void {
    if (this.mode() !== 'draw') return;
    const r = closePolygon(this.editor());
    this.#note(r.ok ? null : r.reason);
    if (!r.ok) return;
    this.#setEditor(r.state);
    this.mode.set('edit');
  }

  select(index: number | null): void {
    if (!this.editable()) return;
    this.menu.set(null);
    this.rejected.set(null);
    this.editor.set(selectVertex(this.editor(), index));
  }

  dragMove(kind: 'vertex' | 'mid', index: number, p: Vec2): void {
    if (!this.editable() || !this.editor().closed) return;
    this.#dragBase ??= this.editor();
    const preview = kind === 'vertex' ? previewMove(this.#dragBase, index, p) : previewInsert(this.#dragBase, index, p);
    this.#dragPreview = preview;
    this.dragInvalid.set(preview.issue !== null);
    this.#note(preview.issue);
    this.editor.set(preview.state);
  }

  dragEnd(): void {
    const base = this.#dragBase;
    const preview = this.#dragPreview;
    this.#dragBase = null;
    this.#dragPreview = null;
    this.dragInvalid.set(false);
    if (base === null || preview === null) return;
    const r = commitDrag(preview);
    if (!r.ok) {
      this.editor.set(base);
      this.#note(r.reason);
      return;
    }
    this.editor.set(base);
    this.#setEditor(r.state);
    this.#note(null);
    this.#invalidate();
  }

  /** 選んだ頂点(index があればその頂点)を消す。 */
  removeVertex(index: number | null = this.editor().selected): void {
    if (!this.editable() || index === null) return;
    const r = removeVertex(this.editor(), index);
    this.#note(r.ok ? null : r.reason);
    if (!r.ok) return;
    this.#setEditor(r.state);
    this.#invalidate();
  }

  openMenu(index: number, x: number, y: number): void {
    if (!this.editable()) return;
    this.editor.set(selectVertex(this.editor(), index));
    this.menu.set({ index, x, y });
  }

  closeMenu(): void {
    this.menu.set(null);
  }

  /** Backspace・Delete・Escape(機能設計 §10.4.4)。 */
  key(code: 'Backspace' | 'Delete' | 'Escape'): void {
    const mode = this.mode();
    if (mode === 'idle' || mode === 'calc') return;
    if (!this.editor().closed) {
      if (code === 'Backspace') {
        this.#note(null);
        this.#setEditor(undoVertex(this.editor()));
      } else if (code === 'Escape') {
        this.#note(null);
        this.#setEditor(EMPTY_EDITOR);
      }
      return;
    }
    if (code === 'Delete') this.removeVertex();
    else if (code === 'Escape') this.select(null);
  }

  /** ポリゴンを消す(置いている状態へ)。 */
  clearPolygon(): void {
    if (!this.editable()) return;
    this.#note(null);
    this.result.set(null);
    this.failure.set(null);
    this.unsaved.set(false);
    this.#setEditor(EMPTY_EDITOR);
    this.mode.set('draw');
  }

  setConditions(patch: Partial<ConditionState>): void {
    if (!this.editable()) return;
    this.conditions.set({ ...this.conditions(), ...patch });
    this.#invalidate();
  }

  // ---- 計算 ----

  /** 押せない理由(押せるなら null)。 */
  readonly blocked = computed<'notClosed' | 'preparing' | null>(() => {
    if (!this.editor().closed) return 'notClosed';
    return this.#deps.site.volumeReady() ? null : 'preparing';
  });

  async compute(): Promise<void> {
    const mode = this.mode();
    if ((mode !== 'edit' && mode !== 'done' && mode !== 'fail') || this.blocked() !== null) return;
    const handle = this.#deps.site.handle;
    if (handle === null) return;
    const sources = this.#deps.site.volumeSources();
    const editor = this.editor();
    const cond = this.conditions();
    const cs = cond.cellSize;
    const box = this.#deps.site.bounds();
    const origin = computeOrigin(editor.vertices, cs, this.provisional(), box?.min[2] ?? 0);
    const rel = translate(editor.vertices, origin[0], origin[1]);
    const grid = gridSpec(rel, cs);
    this.result.set(null);
    this.failure.set(null);
    this.unsaved.set(false);
    this.saving.set(null);
    if (cellCount(grid) > MAX_CELLS) {
      this.#fail({ reason: 'tooLarge', retry: false });
      return;
    }
    const base: BaseCondition = cond.base === 'surface' ? { kind: 'surface' } : { kind: 'horizontal', height: cond.horizontal === 'value' && cond.horizontalValue !== null ? cond.horizontalValue - origin[2] : null };
    const rc = recordConditions(cond);
    const ceiling: Ceiling = rc.ceiling === null ? null : rc.ceiling.ref === 'base' ? rc.ceiling : { ref: 'site', z: rc.ceiling.z - origin[2] };
    const ceilingZ = ceilingBeforeRead(rc);

    this.#stopRun();
    const run: Run = { generation: ++this.#generation, abort: new AbortController(), acks: new Map(), finish: null, rows: grid.rows };
    this.#run = run;
    this.mode.set('calc');
    this.progress.set({ stage: 'hierarchy', fraction: 0, step: 1, points: 0 });
    const worker = this.#ensureWorker();
    const begin: VolumeRequest = {
      type: 'begin',
      generation: run.generation,
      origin,
      polygon: rel,
      grid,
      base,
      ceiling,
      matrices: sources.map((s) => s.matrix as AffineMatrix12),
      maxBytes: this.#deps.maxBytes ?? MAX_HELD_BYTES,
    };
    worker.postMessage(begin);
    const view = this.#view;
    const reader = new VolumeReader(
      sources,
      { polygon: editor.vertices, ceilingZ, maxBytes: this.#deps.maxBytes ?? MAX_HELD_BYTES },
      {
        loadProxy: (d, n, p, s) => this.#deps.site.nodeLoader.loadProxy(d, n, p, s),
        readNodeBytes: (d, n, p, s) => this.#deps.site.readNodeBytes(d, n, p, s),
        decode: (input, s) => this.#deps.decode(input, s),
        retained: (d, n) => view?.retainedPositions(d, n) ?? null,
        budget: view?.loadBudget ?? { reserve: () => true, release: () => undefined },
        sink: (node) =>
          new Promise<boolean>((resolve) => {
            if (this.#run !== run || run.abort.signal.aborted) return resolve(false);
            run.acks.set(node.node, resolve);
            const message: VolumeRequest = { type: 'node', generation: run.generation, node: node.node, dataset: node.dataset, nodeMin: node.nodeMin, points: node.points, positions: node.positions };
            this.#worker?.postMessage(message, [node.positions.buffer as ArrayBuffer]);
          }),
        progress: (p) => this.#readerProgress(run, p),
        sleep: this.#deps.sleep ?? defaultSleep,
      },
      run.abort.signal,
    );
    const outcome = await reader.run();
    if (this.#run !== run) return;
    if (!outcome.ok) {
      if (outcome.reason === 'aborted') return;
      if (outcome.reason === 'tooLarge') this.#fail({ reason: 'tooLarge', retry: false });
      else if (outcome.reason === 'read') this.#fail({ reason: 'read', kind: outcome.error.kind, retry: true });
      else this.#fail({ reason: 'read', kind: 'invalid', retry: true });
      return;
    }
    this.progress.set({ stage: 'compute', fraction: overallFraction('compute', 0), step: 3, points: outcome.sentPoints });
    const message = await new Promise<VolumeResultMessage | null>((resolve) => {
      run.finish = resolve;
      this.#worker?.postMessage({ type: 'finish', generation: run.generation } satisfies VolumeRequest);
    });
    if (this.#run !== run || message === null) return;
    this.#run = null;
    this.progress.set(null);
    const vertices: VolumeVertex[] = editor.vertices.map(([x, y], i) => {
      const z = message.vertexZ[i];
      return { x, y, z: z === null || z === undefined ? null : z + origin[2] };
    });
    const record: VolumeRecordInput = {
      name: '',
      computedAt: this.#deps.now().toISOString(),
      vertices,
      conditions: rc,
      datasets: sources.map((s) => ({ id: s.id, name: s.name })),
      result: { fill: message.fill, cut: message.cut, area: message.area, maxHeight: message.maxHeight, points: message.points, excluded: message.excluded, filledRatio: message.filledRatio, plane: message.plane },
      grid: { origin, x0: grid.x0, y0: grid.y0, cellSize: cs, cols: grid.cols, rows: grid.rows },
    };
    this.result.set({ record, top: message.top, filled: message.filled });
    this.unsaved.set(true);
    this.showOverlay.set(true);
    this.mode.set('done');
  }

  #readerProgress(run: Run, p: ReaderProgress): void {
    if (this.#run !== run) return;
    if (p.stage === 'hierarchy') {
      this.progress.set({ stage: 'hierarchy', fraction: overallFraction('hierarchy', p.chunksTotal === 0 ? 0 : p.chunksDone / p.chunksTotal), step: 1, points: 0 });
    } else {
      this.progress.set({ stage: 'points', fraction: overallFraction('points', p.estimate === 0 ? 1 : p.pointsSent / p.estimate), step: 2, points: p.pointsSent });
    }
  }

  #ensureWorker(): VolumeWorkerPort {
    if (this.#worker !== null) return this.#worker;
    const worker = this.#deps.createWorker();
    worker.addEventListener('message', (event) => {
      if (this.#worker === worker) this.#onMessage((event as MessageEvent<VolumeResponse>).data);
    });
    worker.addEventListener('error', () => {
      if (this.#worker !== worker) return;
      // worker の例外は計算の失敗とし、立て直す(次の計算で作り直す)。
      this.#dropWorker();
      if (this.#run !== null) this.#fail({ reason: 'compute', retry: true });
    });
    this.#worker = worker;
    return worker;
  }

  #dropWorker(): void {
    const w = this.#worker;
    this.#worker = null;
    w?.terminate();
  }

  #onMessage(m: VolumeResponse): void {
    const run = this.#run;
    if (run === null || m.generation !== run.generation) return;
    if (m.type === 'ack') {
      const resolve = run.acks.get(m.node);
      run.acks.delete(m.node);
      resolve?.(true);
    } else if (m.type === 'progress') {
      this.progress.set({ stage: 'compute', fraction: overallFraction('compute', m.rows / run.rows), step: 3, points: this.progress()?.points ?? 0 });
    } else if (m.type === 'result') {
      run.finish?.(m);
    } else {
      const f: VolumeFailure =
        m.reason === 'vertexNoPoints' && m.vertex !== undefined
          ? { reason: 'vertexNoPoints', vertex: m.vertex, retry: false }
          : m.reason === 'invalid'
            ? { reason: 'compute', retry: true }
            : { reason: m.reason, retry: false };
      this.#fail(f);
    }
  }

  /** 計算を失敗で止める(読み込みを切り、worker を捨てる)。 */
  #fail(f: VolumeFailure): void {
    this.#stopRun();
    this.failure.set(f);
    this.progress.set(null);
    this.mode.set('fail');
  }

  /** 走っている計算を止める: 世代を進め、読み込みを切り(予約は読み取りが返す)、待ちを外し、worker を terminate する。 */
  #stopRun(): void {
    const run = this.#run;
    if (run === null) return;
    this.#run = null;
    this.#generation++;
    run.abort.abort();
    for (const resolve of run.acks.values()) resolve(false);
    run.acks.clear();
    run.finish?.(null);
    this.#dropWorker();
  }

  /** 取り消し: 閉じた(結果なし)へ戻す。ポリゴンと条件は残す。 */
  cancel(): void {
    if (this.mode() !== 'calc') return;
    this.#stopRun();
    this.progress.set(null);
    this.mode.set('edit');
  }

  /** 計算し直す(最初から行う)。 */
  retry(): Promise<void> {
    return this.compute();
  }

  setShowOverlay(on: boolean): void {
    this.showOverlay.set(on);
  }

  // ---- 記録 ----

  async loadList(): Promise<void> {
    const handle = this.#deps.site.handle;
    const generation = this.#siteGeneration;
    if (handle === null) {
      this.records.set([]);
      return;
    }
    const result = await this.#deps.api.volumeList(handle);
    if (generation !== this.#siteGeneration) return;
    if (!result.ok) {
      if (result.error.kind !== 'aborted') this.listError.set(result.error.kind);
      return;
    }
    this.listError.set(null);
    this.records.set(result.value.items);
    this.listReset.set(result.value.reset);
  }

  /** 記録を開く(計算中は開かない。保存していない結果があれば確かめる)。 */
  async openRecord(item: VolumeListItem): Promise<void> {
    if (!item.readable || this.mode() === 'calc') return;
    const handle = this.#deps.site.handle;
    if (handle === null) return;
    if (this.unsaved() && !(await this.#ask({ kind: 'discard' }))) return;
    const generation = this.#siteGeneration;
    const result = await this.#deps.api.volumeLoad(handle, item.id);
    if (generation !== this.#siteGeneration) return;
    if (!result.ok) {
      this.listError.set(result.error.kind);
      return;
    }
    const { record, top, filled } = result.value;
    const wasIdle = this.mode() === 'idle';
    this.#stopRun();
    this.#resetMeasure();
    const vertices = record.vertices.map((v): Vec2 => [v.x, v.y]);
    this.editor.set({ vertices, closed: true, selected: null });
    this.provisional.set(record.vertices.map((v) => v.z));
    this.conditions.set(conditionState(record.conditions));
    const { id: _id, savedAt: _savedAt, ...input } = record;
    this.result.set({ record: input, top, filled });
    this.recordName.set(record.name);
    this.mode.set('done');
    this.plan.set(true);
    if (wasIdle) this.#view?.beginMeasure();
    else this.#view?.setPlan(true);
    const b = bounds(vertices);
    this.#view?.fitPlan(b);
  }

  saveStart(): void {
    if (this.mode() !== 'done' || this.result() === null) return;
    this.saveError.set(null);
    this.saving.set({ name: this.recordName() ?? this.#deps.defaultName(this.#deps.now()) });
  }

  saveCancel(): void {
    this.saving.set(null);
  }

  /** 保存する(同じ名前は確かめて上書き)。 */
  async save(name: string): Promise<void> {
    const outcome = this.result();
    const handle = this.#deps.site.handle;
    if (outcome === null || handle === null || this.mode() !== 'done') return;
    const record: VolumeRecordInput = { ...outcome.record, name: name.trim() };
    this.saveError.set(null);
    let result = await this.#deps.api.volumeSave(handle, { record, top: outcome.top, filled: outcome.filled, overwrite: false });
    if (result.ok && 'exists' in result.value) {
      if (!(await this.#ask({ kind: 'overwrite', name: record.name }))) return;
      result = await this.#deps.api.volumeSave(handle, { record, top: outcome.top, filled: outcome.filled, overwrite: true });
    }
    if (!result.ok) {
      this.saveError.set(result.error.kind);
      return;
    }
    if ('saved' in result.value) {
      const id = result.value.saved;
      this.created.update((c) => ({ id, name: record.name, seq: (c?.seq ?? 0) + 1 }));
    }
    if (this.result() !== outcome) return;
    this.saving.set(null);
    this.unsaved.set(false);
    this.recordName.set(record.name);
    await this.loadList();
  }

  async deleteRecord(item: VolumeListItem): Promise<void> {
    const handle = this.#deps.site.handle;
    if (handle === null) return;
    if (!(await this.#ask({ kind: 'delete', name: item.name }))) return;
    const result = await this.#deps.api.volumeDelete(handle, item.id);
    if (!result.ok) this.listError.set(result.error.kind);
    await this.loadList();
  }

  // ---- 確認 ----

  #ask(c: VolumeConfirm): Promise<boolean> {
    this.#answer(false);
    this.confirm.set(c);
    return new Promise((resolve) => {
      this.#confirmResolve = resolve;
    });
  }

  /** 確認に答える。 */
  answer(ok: boolean): void {
    this.#answer(ok);
  }

  #answer(ok: boolean): void {
    const resolve = this.#confirmResolve;
    this.#confirmResolve = null;
    this.confirm.set(null);
    resolve?.(ok);
  }

  // ---- 試験の口 ----

  probe(): VolumeProbe {
    const r = this.result()?.record.result ?? null;
    const f = this.failure();
    return {
      state: this.mode(),
      vertices: this.editor().vertices.length,
      result: r === null ? null : { fill: r.fill, cut: r.cut, area: r.area, maxHeight: r.maxHeight, points: r.points, excluded: r.excluded, filledRatio: r.filledRatio },
      failure: f?.reason ?? null,
      vertex: f?.vertex ?? null,
    };
  }
}
