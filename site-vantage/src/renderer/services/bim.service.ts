// 右パネルの「部材の当てはめ」の節の状態(詳細設計 §18.5.1、機能設計 §17.9・§17.10)。記録の写し・未保存・選択と絞り込み・
// 範囲とラベルの選び・BimRun の生成と取り消し・書き出しを持つ。状態は signal。Angular を知らない依存は deps で受ける(試験で差し替える)。
// 操作ごとの保存は applyChange で仮に当ててすぐ描き直し、bim:update が失敗すれば未保存の印を付けて変更を残す。bim:changed で読み直すときは、
// 読んだ値に未保存の変更を重ねる。「保存し直す」は失敗した操作を同じ opId で送り直す(応答を失った先の書き込みを 2 度当てないため)。
// サイトの世代が変わる・ログイン状態を失うと実行を取り消し、記録の写し・選択・絞り込み・未保存・範囲とラベルの選びを捨てる。
import { computed, signal } from '@angular/core';
import type { AiPanorama, AiStatus } from '../../shared/ai-api.ts';
import {
  type BimBridge,
  type BimChanged,
  type BimChangeRequest,
  type BimKindNameKey,
  type BimLoaded,
  type BimMember,
  type BimOp,
  type BimParams,
  type BimProgress,
  type BimRange,
  type BimRunRecord,
  type BimStats,
  type BimCommitted,
  BIM_LIMITS,
  applyChange,
} from '../../shared/bim-api.ts';
import { boxCenter, inRange, memberBox } from '../../shared/bim-match.ts';
import type { AuthView, FloorView } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { ResultError } from '../../shared/result.ts';
import { DEFAULT_BIM_FILTER, type BimFilter, type BimSort, visibleMembers } from '../bim/bim-list.ts';
import type { BimRun, BimRunInput, BimRunLabel, BimRunOutcome, BimRunProgress } from '../bim/bim-run.ts';
import type { CloudView } from '../view/cloud-view.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';

/** 点の読み取りが使うビューの口(表示が保持しているノードの写しと、表示と共有の読み込み途中の予算)。 */
export type BimReaderView = Pick<CloudView, 'retainedPositions' | 'retainedIndices' | 'loadBudget'>;

export type BimServiceBridge = Pick<BimBridge, 'bimLoad' | 'bimUpdate' | 'bimDelete' | 'bimExport' | 'onBimProgress' | 'onBimChanged'>;
export type BimRunPort = Pick<BimRun, 'start' | 'cancel' | 'retrySave' | 'discard' | 'state' | 'progress' | 'onProgress' | 'runId' | 'probe'>;

/** 3D の重ねの口(view/bim/bim-controller.ts)。3D 表示ができる前は null。 */
export interface BimViewPort {
  update(draw: BimDrawState): void;
  /** 一覧から選んだ部材へ視点を寄せる。 */
  focus(id: string): void;
  /** 視点を position へ置いて target へ向ける(証拠のパノラマ。パノラマの表示の口が無い版)。 */
  lookFrom(position: Vec3, target: Vec3): void;
  clear(): void;
}

export type BimGizmoMode = 'none' | 'move' | 'rotate';

/** 層が描く状態。 */
export interface BimDrawState {
  /** 3D に出す部材(種類と確認の状態の小札で絞ったもの。確度の下限は当てない)。 */
  readonly members: readonly BimMember[];
  readonly selected: string | null;
  readonly gizmo: BimGizmoMode;
  readonly residual: boolean;
  /** 範囲の枠(範囲を選んでいる間)。 */
  readonly range: CropBox | null;
}

export interface BimSitePort {
  handle(): number | null;
  volumeSources(): FullResSource[];
}

/** 範囲とラベルの選び。 */
export type BimRangeKind = 'crop' | 'floor';
export interface BimLabelChoice {
  readonly labelId: string;
  readonly use: boolean;
  /** 種類の番号 1〜7。 */
  readonly kind: number;
}

export interface BimServiceDeps {
  readonly bridge: BimServiceBridge;
  status(): AiStatus | null;
  readonly site: BimSitePort;
  /** クロップしている箱(クロップしていなければ null)。 */
  crop(): CropBox | null;
  /** site model の階(読めなければ null)とサイトの箱。 */
  floors(): readonly FloorView[] | null;
  siteBox(): Box3 | null;
  /** 1 回の実行を作る(view は 3D 表示ができる前は null)。 */
  createRun(input: BimRunInput, changed: () => void, view: BimReaderView | null): BimRunPort;
  /** 操作 ID・要求 ID(小文字の UUID)。 */
  newId(): string;
  /** 変えた日時に使う今(ISO 8601)。 */
  now(): string;
  /** 書き出しの種類の表示名(書き出しの時点の言語)。 */
  kindNames(): Readonly<Record<BimKindNameKey, string>>;
  /** 範囲の中に確定した部材があるときの確かめ(件数を出す)。 */
  confirmReplace?(count: number): Promise<boolean>;
  /** ai:panoramas の写し(証拠のパノラマの位置)。 */
  panoramas?(): readonly AiPanorama[];
}

export type BimPhase = 'idle' | 'running' | 'cancelling' | 'saveFailed' | 'exporting';

export type BimRecordView =
  | { readonly state: 'none' }
  | { readonly state: 'ok'; readonly version: string | null; readonly writable: boolean; readonly members: readonly BimMember[]; readonly runs: readonly BimRunRecord[] }
  | { readonly state: 'unreadable'; readonly reason: 'corrupt' | 'newerFormat'; readonly version: string };

/** 直前の実行の結果の行。 */
export type BimResultRow =
  | { readonly kind: 'committed'; readonly committed: BimCommitted; readonly stats: BimStats }
  | { readonly kind: 'empty'; readonly stats: BimStats }
  | { readonly kind: 'failed'; readonly error: ResultError; readonly retry: boolean }
  | { readonly kind: 'saveFailed'; readonly error: ResultError }
  | { readonly kind: 'exported'; readonly count: number }
  | { readonly kind: 'exportFailed'; readonly error: ResultError };

/** 保存を待つ・保存に失敗した 1 回の操作。 */
interface PendingOp {
  readonly opId: string;
  readonly changes: readonly BimChangeRequest[];
  failed: boolean;
}

/** 範囲の箱。階は水平がサイトの箱の全体、高さは床 − 0.05 m から上端(無ければ次に高い床、それも無ければサイトの箱の上面)+ 0.05 m(機能設計 §17.4.1)。 */
export function floorRangeBox(floors: readonly FloorView[], index: number, site: Box3): CropBox | null {
  const f = floors[index];
  if (f === undefined) return null;
  const higher = floors.map((x) => x.floor).filter((z) => z > f.floor);
  const top = f.top ?? (higher.length > 0 ? Math.min(...higher) : null);
  const z0 = f.floor - 0.05;
  const z1 = top === null ? site.max[2] : top + 0.05;
  if (!(z1 > z0)) return null;
  const sx = site.max[0] - site.min[0];
  const sy = site.max[1] - site.min[1];
  return { center: [(site.min[0] + site.max[0]) / 2, (site.min[1] + site.max[1]) / 2, (z0 + z1) / 2], size: [Math.max(sx, 0.1), Math.max(sy, 0.1), z1 - z0], yaw: 0 };
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export class BimService {
  readonly #deps: BimServiceDeps;
  #generation = 0;
  #handle: number | null = null;
  #run: BimRunPort | null = null;
  #view: BimViewPort | null = null;
  #reader: BimReaderView | null = null;
  /** 読んだ記録(未保存を重ねる前)。 */
  readonly #base = signal<BimRecordView>({ state: 'none' });
  readonly #pending = signal<readonly PendingOp[]>([]);

  readonly phase = signal<BimPhase>('idle');
  readonly progress = signal<BimRunProgress | null>(null);
  readonly result = signal<BimResultRow | null>(null);
  /** 保存の失敗の理由(操作ごとの保存)。 */
  readonly saveError = signal<ResultError | null>(null);
  /** 書き出しを止めた理由(未保存)。 */
  readonly exportBlocked = signal<'unsaved' | null>(null);
  readonly selected = signal<string | null>(null);
  readonly checked = signal<ReadonlySet<string>>(EMPTY_SET);
  readonly filter = signal<BimFilter>(DEFAULT_BIM_FILTER);
  readonly sort = signal<BimSort>('confidenceAsc');
  readonly gizmo = signal<BimGizmoMode>('none');
  readonly residual = signal(false);
  readonly rangeKind = signal<BimRangeKind | null>(null);
  readonly floorIndex = signal<number | null>(null);
  readonly labelChoices = signal<readonly BimLabelChoice[]>([]);

  /** 記録の写しに未保存の変更を重ねたもの(描き直しはこの値で行う)。 */
  readonly record = computed<BimRecordView>(() => {
    const base = this.#base();
    if (base.state !== 'ok') return base;
    const pending = this.#pending();
    if (pending.length === 0) return base;
    const byId = new Map(base.members.map((m) => [m.id, m] as const));
    for (const op of pending) {
      for (const c of op.changes) {
        const m = byId.get(c.id);
        if (m === undefined) continue;
        const r = applyChange(m, c, c.basis);
        if (r.ok) byId.set(c.id, r.member);
      }
    }
    return { ...base, members: base.members.map((m) => byId.get(m.id) ?? m) };
  });
  readonly members = computed<readonly BimMember[]>(() => {
    const r = this.record();
    return r.state === 'ok' ? r.members : [];
  });
  /** 保存に失敗した変更を持つ部材の ID。 */
  readonly unsavedIds = computed<ReadonlySet<string>>(() => new Set(this.#pending().filter((p) => p.failed).flatMap((p) => p.changes.map((c) => c.id))));
  readonly unsaved = computed(() => this.unsavedIds().size);
  readonly listed = computed(() => visibleMembers(this.members(), this.filter(), this.sort()));
  readonly selectedMember = computed(() => this.members().find((m) => m.id === this.selected()) ?? null);
  readonly rangeBox = computed<CropBox | null>(() => {
    const kind = this.rangeKind();
    if (kind === 'crop') return this.#deps.crop();
    if (kind === 'floor') {
      const floors = this.#deps.floors();
      const site = this.#deps.siteBox();
      const i = this.floorIndex();
      return floors === null || site === null || i === null ? null : floorRangeBox(floors, i, site);
    }
    return null;
  });
  readonly running = computed(() => this.phase() === 'running' || this.phase() === 'cancelling');
  /** 「部材を当てはめる」を押せない理由(押せれば null)。 */
  readonly runBlock = computed<'noSite' | 'noRange' | 'unusable' | 'busy' | 'running' | 'saveFailed' | 'unreadable' | null>(() => {
    if (this.#handle === null) return 'noSite';
    if (this.running()) return 'running';
    if (this.phase() === 'saveFailed') return 'saveFailed';
    if (this.#base().state === 'unreadable') return 'unreadable';
    const s = this.#deps.status();
    if (s === null || !s.bim.usable) return 'unusable';
    if (s.running !== null) return 'busy';
    return this.rangeBox() === null ? 'noRange' : null;
  });
  readonly exportBlock = computed<'noSite' | 'unusable' | 'busy' | 'running' | 'unsaved' | null>(() => {
    if (this.#handle === null) return 'noSite';
    if (this.phase() !== 'idle') return 'running';
    const s = this.#deps.status();
    if (s === null || !s.bim.usable) return 'unusable';
    if (s.running !== null) return 'busy';
    return this.unsaved() > 0 ? 'unsaved' : null;
  });

  constructor(deps: BimServiceDeps) {
    this.#deps = deps;
    deps.bridge.onBimProgress((p) => this.#onProgress(p));
    deps.bridge.onBimChanged((c) => void this.#onChanged(c));
  }

  /** 点の読み取りが使うビュー(外すときは null)。 */
  attachReader(view: BimReaderView | null): void {
    this.#reader = view;
  }

  /** 3D 表示の層を付ける(外すときは null)。 */
  attachView(view: BimViewPort | null): void {
    this.#view = view;
    this.redraw();
  }

  /** 層の描き直し(選択・絞り込み・記録・残差の入切が変わったとき。画面の effect も呼ぶ)。 */
  redraw(): void {
    this.#view?.update(this.drawState());
  }

  drawState(): BimDrawState {
    const f = this.filter();
    return {
      members: this.members().filter((m) => f.kinds.has(m.kind) && f.states.has(m.state)),
      selected: this.selected(),
      gizmo: this.gizmo(),
      residual: this.residual(),
      range: this.running() ? null : this.rangeBox(),
    };
  }

  // ---- サイトとログイン ----

  /** 開いているサイトが変わった(閉じたら null): 実行を取り消し、写しと選びを捨て、記録を読む。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#abandon();
    this.#handle = handle;
    if (handle === null) return;
    await this.reload();
  }

  /** ログイン済みでなくなれば実行を取り消す。 */
  authChanged(auth: AuthView | null): void {
    if (auth?.state === 'loggedIn') return;
    if (this.#run !== null) this.#abandon(false);
  }

  #abandon(clearAll = true): void {
    this.#generation++;
    const run = this.#run;
    this.#run = null;
    if (run !== null) void run.cancel().then(() => (run.state() === 'saveFailed' ? run.discard() : undefined));
    this.phase.set('idle');
    this.progress.set(null);
    if (!clearAll) return;
    this.#base.set({ state: 'none' });
    this.#pending.set([]);
    this.result.set(null);
    this.saveError.set(null);
    this.exportBlocked.set(null);
    this.selected.set(null);
    this.checked.set(EMPTY_SET);
    this.filter.set(DEFAULT_BIM_FILTER);
    this.sort.set('confidenceAsc');
    this.gizmo.set('none');
    this.residual.set(false);
    this.rangeKind.set(null);
    this.floorIndex.set(null);
    this.labelChoices.set([]);
    this.#view?.clear();
  }

  /** 記録を読み直す(未保存の変更は残し、読んだ値に重ねる)。 */
  async reload(): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const generation = this.#generation;
    const r = await this.#deps.bridge.bimLoad(handle);
    if (generation !== this.#generation || !r.ok) return;
    this.#base.set(viewOf(r.value));
    // 消えた部材の選択は外す。
    const ids = new Set(this.members().map((m) => m.id));
    if (this.selected() !== null && !ids.has(this.selected()!)) this.selected.set(null);
    this.checked.set(new Set([...this.checked()].filter((id) => ids.has(id))));
    this.redraw();
  }

  async #onChanged(c: BimChanged): Promise<void> {
    if (c.handle !== this.#handle) return;
    const base = this.#base();
    if (base.state === 'ok' && base.version === c.version) return;
    await this.reload();
  }

  #onProgress(p: BimProgress): void {
    const run = this.#run;
    if (run === null) return;
    run.onProgress(p);
    this.progress.set(run.progress());
  }

  // ---- 選択と表示 ----

  select(id: string | null, fromList = false): void {
    this.selected.set(id);
    if (id === null) {
      this.gizmo.set('none');
      this.residual.set(false);
    }
    this.redraw();
    if (fromList && id !== null) this.#view?.focus(id);
  }

  setFilter(filter: BimFilter): void {
    this.filter.set(filter);
    this.redraw();
  }

  setChecked(id: string, on: boolean): void {
    const next = new Set(this.checked());
    if (on) next.add(id);
    else next.delete(id);
    this.checked.set(next);
  }

  setGizmo(mode: BimGizmoMode): void {
    this.gizmo.set(mode);
    this.redraw();
  }

  setResidual(on: boolean): void {
    this.residual.set(on);
    this.redraw();
  }

  setRange(kind: BimRangeKind | null, floorIndex: number | null = null): void {
    this.rangeKind.set(kind);
    this.floorIndex.set(kind === 'floor' ? floorIndex : null);
    this.redraw();
  }

  setLabelChoices(choices: readonly BimLabelChoice[]): void {
    this.labelChoices.set(choices.slice(0, BIM_LIMITS.labels));
  }

  /** 証拠のパノラマの位置(ai:panoramas の写しに無ければ null で、行を押せない)。 */
  panoramaPosition(imageId: number): Vec3 | null {
    return this.#deps.panoramas?.().find((p) => p.imageId === imageId)?.position ?? null;
  }

  /** 証拠のパノラマの位置から選んだ部材の中心を見る。 */
  openPanorama(imageId: number): boolean {
    const m = this.selectedMember();
    const position = this.panoramaPosition(imageId);
    if (m === null || position === null || this.#view === null) return false;
    this.#view.lookFrom(position, boxCenter(memberBox(m)));
    return true;
  }

  // ---- 操作ごとの保存(機能設計 §17.10.2) ----

  /** 1 つの部材への変更。受けない遷移・受け付けない値は理由を返し、送らない。 */
  async change(id: string, op: BimOp, params?: BimParams): Promise<string | null> {
    const m = this.members().find((x) => x.id === id);
    if (m === undefined) return 'missing';
    const r = applyChange(m, { op, ...(params === undefined ? {} : { params }) }, this.#deps.now());
    if (!r.ok) return r.reason;
    await this.#send([{ id, op, ...(params === undefined ? {} : { params }), basis: m.changedAt }]);
    return null;
  }

  /** まとめての操作。受けない部材を先に除いて 1 回の bim:update にする(全部除かれたら送らない)。返すのは送った件数。 */
  async bulk(ids: Iterable<string>, op: 'approve' | 'reject' | 'revert'): Promise<number> {
    const now = this.#deps.now();
    const byId = new Map(this.members().map((m) => [m.id, m] as const));
    const changes: BimChangeRequest[] = [];
    for (const id of ids) {
      const m = byId.get(id);
      if (m === undefined || !applyChange(m, { op }, now).ok) continue;
      changes.push({ id, op, basis: m.changedAt });
    }
    if (changes.length === 0) return 0;
    await this.#send(changes);
    return changes.length;
  }

  /** 保存に失敗した操作を同じ opId で送り直す。 */
  async saveAgain(): Promise<boolean> {
    const failed = this.#pending().filter((p) => p.failed);
    let allOk = true;
    for (const op of failed) allOk = (await this.#flush(op)) && allOk;
    return allOk;
  }

  async #send(changes: readonly BimChangeRequest[]): Promise<void> {
    const op: PendingOp = { opId: this.#deps.newId(), changes, failed: false };
    this.#pending.set([...this.#pending(), op]);
    this.redraw();
    await this.#flush(op);
  }

  async #flush(op: PendingOp): Promise<boolean> {
    const handle = this.#handle;
    const base = this.#base();
    if (handle === null || base.state !== 'ok') return false;
    const generation = this.#generation;
    const r = await this.#deps.bridge.bimUpdate({ handle, changes: op.changes, version: base.version, opId: op.opId });
    if (generation !== this.#generation) return false;
    if (!r.ok) {
      op.failed = true;
      this.#pending.set([...this.#pending()]);
      this.saveError.set(r.error);
      this.redraw();
      return false;
    }
    // 変えた部材の新しい値を写しへ当て、未保存の印を外す。
    const now = this.#base();
    if (now.state === 'ok') {
      const updated = new Map(r.value.members.map((m) => [m.id, m] as const));
      this.#base.set({ ...now, version: r.value.version, members: now.members.map((m) => updated.get(m.id) ?? m) });
    }
    this.#pending.set(this.#pending().filter((p) => p !== op));
    if (!this.#pending().some((p) => p.failed)) this.saveError.set(null);
    this.redraw();
    return true;
  }

  /** 部材を消す(ids)か全部消す(all)。 */
  async remove(target: { readonly ids: readonly string[] } | { readonly all: true }): Promise<ResultError | null> {
    const handle = this.#handle;
    const base = this.#base();
    if (handle === null || base.state === 'none') return { kind: 'aborted' };
    const version = base.state === 'ok' ? base.version : base.version;
    const r = await this.#deps.bridge.bimDelete('all' in target ? { handle, all: true, version } : { handle, ids: target.ids, version });
    if (!r.ok) return r.error;
    if ('all' in target) this.#pending.set([]);
    else this.#pending.set(this.#pending().filter((p) => !p.changes.some((c) => target.ids.includes(c.id))));
    await this.reload();
    return null;
  }

  // ---- 未保存(UnsavedGuardService の口) ----

  unsavedCount(): number {
    return this.unsaved();
  }

  async discardUnsaved(): Promise<void> {
    this.#pending.set([]);
    this.saveError.set(null);
    this.redraw();
  }

  // ---- 実行 ----

  /** 範囲の中の確定・却下の部材の数(押した後の確かめに出す)。 */
  confirmedInRange(): number {
    const box = this.rangeBox();
    if (box === null) return 0;
    return this.members().filter((m) => m.state !== 'candidate' && inRange(m, box)).length;
  }

  /** 部材を当てはめる。 */
  async run(): Promise<BimRunOutcome | null> {
    if (this.runBlock() !== null || this.#handle === null) return null;
    const box = this.rangeBox();
    const kind = this.rangeKind();
    if (box === null || kind === null) return null;
    const confirmed = this.confirmedInRange();
    if (confirmed > 0 && this.#deps.confirmReplace !== undefined && !(await this.#deps.confirmReplace(confirmed))) return null;
    const range: BimRange = kind === 'crop' ? { kind: 'crop', box } : { kind: 'floor', floorIndex: this.floorIndex()!, box };
    const labels: BimRunLabel[] = this.labelChoices()
      .filter((l) => l.use)
      .map((l) => ({ labelId: l.labelId, kind: l.kind }));
    const generation = this.#generation;
    const run = this.#deps.createRun({ handle: this.#handle, range, labels, sources: this.#deps.site.volumeSources() }, () => {
      if (this.#run === run) this.progress.set(run.progress());
    }, this.#reader);
    this.#run = run;
    this.result.set(null);
    this.phase.set('running');
    this.redraw();
    return this.#await(run, run.start(), generation);
  }

  async #await(run: BimRunPort, p: Promise<BimRunOutcome>, generation: number): Promise<BimRunOutcome | null> {
    const outcome = await p;
    if (generation !== this.#generation || this.#run !== run) return outcome;
    switch (outcome.kind) {
      case 'committed':
        this.#run = null;
        this.phase.set('idle');
        this.result.set(outcome);
        await this.reload();
        break;
      case 'empty':
        this.#run = null;
        this.phase.set('idle');
        this.result.set(outcome);
        break;
      case 'saveFailed':
        this.phase.set('saveFailed');
        this.result.set(outcome);
        break;
      case 'failed':
        // やり直せる失敗は BimRun を残す(「やり直す」は最初から)。
        if (!outcome.retry) this.#run = null;
        this.phase.set('idle');
        this.result.set(outcome);
        break;
      case 'cancelled':
        this.#run = null;
        this.phase.set('idle');
        break;
    }
    this.progress.set(null);
    this.redraw();
    return outcome;
  }

  async cancel(): Promise<void> {
    const run = this.#run;
    if (run === null || this.phase() !== 'running') return;
    this.phase.set('cancelling');
    await run.cancel();
  }

  /** 読み込みの失敗の後のやり直し(見積もりから)。 */
  async retry(): Promise<BimRunOutcome | null> {
    const run = this.#run;
    const r = this.result();
    if (run === null || r?.kind !== 'failed' || !r.retry) return null;
    this.result.set(null);
    this.phase.set('running');
    return this.#await(run, run.start(), this.#generation);
  }

  /** 保存の失敗の後の「保存し直す」。 */
  async retrySave(): Promise<BimRunOutcome | null> {
    const run = this.#run;
    if (run === null || this.phase() !== 'saveFailed') return null;
    this.phase.set('running');
    return this.#await(run, run.retrySave(), this.#generation);
  }

  /** 保存の失敗の後の「捨てる」。 */
  async discardResult(): Promise<void> {
    const run = this.#run;
    if (run === null || this.phase() !== 'saveFailed') return;
    this.#run = null;
    await run.discard();
    this.phase.set('idle');
    this.result.set(null);
  }

  /** 試験の読み取りの口(実行の状態)。 */
  runProbe(): ReturnType<BimRunPort['probe']> | null {
    return this.#run?.probe() ?? null;
  }

  // ---- 書き出し(機能設計 §17.9.7) ----

  /** 未保存があれば送らずに止める。 */
  async export(format: 'ifc' | 'glb'): Promise<BimResultRow | null> {
    const handle = this.#handle;
    if (handle === null) return null;
    if (this.unsaved() > 0) {
      this.exportBlocked.set('unsaved');
      return null;
    }
    this.exportBlocked.set(null);
    if (this.exportBlock() !== null) return null;
    this.phase.set('exporting');
    const r = await this.#deps.bridge.bimExport({ handle, format, requestId: this.#deps.newId(), kindNames: this.#deps.kindNames() });
    this.phase.set('idle');
    if (!r.ok && r.error.kind === 'aborted') return null;
    const row: BimResultRow = r.ok ? { kind: 'exported', count: r.value.count } : { kind: 'exportFailed', error: r.error };
    this.result.set(row);
    return row;
  }
}

function viewOf(loaded: BimLoaded): BimRecordView {
  switch (loaded.state) {
    case 'ok':
      return { state: 'ok', version: loaded.version, writable: loaded.writable, members: loaded.members, runs: loaded.runs };
    case 'empty':
      return { state: 'ok', version: null, writable: true, members: [], runs: [] };
    case 'unreadable':
      return { state: 'unreadable', reason: loaded.reason, version: loaded.version };
  }
}
