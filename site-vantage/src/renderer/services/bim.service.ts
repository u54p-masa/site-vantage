// 右パネルの「部材の当てはめ」の節の状態(詳細設計 §18.5.1、機能設計 §17.9・§17.10)。記録の写し・未保存・選択と絞り込み・
// 範囲とラベルの選び・BimRun の生成と取り消し・書き出しを持つ。状態は signal。Angular を知らない依存は deps で受ける(試験で差し替える)。
// 操作ごとの保存は applyChange で仮に当ててすぐ描き直し、bim:update が失敗すれば未保存の印を付けて変更を残す。bim:changed で読み直すときは、
// 読んだ値に未保存の変更を重ねる。「保存し直す」は失敗した操作を同じ opId で送り直す(応答を失った先の書き込みを 2 度当てないため)。
// サイトの世代が変わる・ログイン状態を失うと実行を取り消し、記録の写し・選択・絞り込み・未保存・範囲とラベルの選びを捨てる。
// オブジェクト(詳細設計 §20.5.1): 記録に属するファイルのバイト列の写しと解いたメッシュを名前で持ち(名前は中身で決まるので作り直さない)、
// bim:load の known に渡し、参照されなくなった名前は読み直しのたびに捨てる。形を読めないオブジェクトの理由・オブジェクト化の範囲と結果の行・
// 印の入切(選び直すと全部切)・分ける平面(実行の間は変えない)・つなぐの対象(チェックした順)を持つ。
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
  type BimRecordMember,
  type BimUnreadableReason,
  BIM_LIMITS,
  applyChange,
} from '../../shared/bim-api.ts';
import { type BimMarks, type BimObject, parseMarks } from '../../shared/bim-object-api.ts';
import { objectInRange, objectReadBox } from '../../shared/bim-object-geometry.ts';
import { boxCenter, inRange, memberBox } from '../../shared/bim-match.ts';
import type { AuthView, FloorView } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { ResultError } from '../../shared/result.ts';
import { DEFAULT_BIM_FILTER, type BimFilter, type BimSort, visibleMembers } from '../bim/bim-list.ts';
import { ALL_MARKS_OFF, type ObjectGeometry, type ObjectMarkSwitch, decodeObjectGlb, placeGeometry } from '../bim/bim-object-mesh.ts';
import type { BimRun, BimRunInput, BimRunJob, BimRunLabel, BimRunOutcome, BimRunProgress } from '../bim/bim-run.ts';
import { DEFAULT_SPLIT_PLANE, type SplitPlaneState, type SplitSides, clampSplitPlane, countSides, sitePlane, withOrientation } from '../bim/bim-split-plane.ts';
import type { CloudView } from '../view/cloud-view.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';

/** 点の読み取りが使うビューの口(表示が保持しているノードの写しと、表示と共有の読み込み途中の予算)。 */
export type BimReaderView = Pick<CloudView, 'retainedPositions' | 'retainedIndices' | 'loadBudget'>;

export type BimServiceBridge = Pick<BimBridge, 'bimLoad' | 'bimUpdate' | 'bimDelete' | 'bimExport' | 'onBimProgress' | 'onBimChanged'>;
export type BimRunPort = Pick<BimRun, 'start' | 'cancel' | 'retrySave' | 'discard' | 'state' | 'progress' | 'onProgress' | 'runId' | 'probe'>;

/** 分ける平面(選んだオブジェクトの外接箱の局所の座標。§20.5.5)。 */
export interface BimSplitState extends SplitPlaneState {
  readonly objectId: string;
}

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
  /** 3D に出すオブジェクト(同じ小札で絞ったもの)。 */
  readonly objects: readonly BimObject[];
  /** オブジェクトの ID → 解いたメッシュ(glTF の座標のまま)と印。形を読めないものは無い。 */
  readonly geometries: ReadonlyMap<string, ObjectGeometry>;
  readonly marks: ReadonlyMap<string, BimMarks>;
  readonly unreadable: ReadonlySet<string>;
  /** 選んだオブジェクトの印の入切。 */
  readonly markSwitch: ObjectMarkSwitch;
  /** 分ける平面(出していなければ null)。 */
  readonly split: BimSplitState | null;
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
  /** GLB を解く(既定は bim-object-mesh.ts の decodeObjectGlb)。 */
  decodeGlb?(bytes: Uint8Array): Promise<ObjectGeometry | null>;
}

export type BimPhase = 'idle' | 'running' | 'cancelling' | 'saveFailed' | 'exporting';

export type BimRecordView =
  | { readonly state: 'none' }
  | { readonly state: 'ok'; readonly version: string | null; readonly writable: boolean; readonly members: readonly BimRecordMember[]; readonly runs: readonly BimRunRecord[] }
  | { readonly state: 'unreadable'; readonly reason: 'corrupt' | 'newerFormat'; readonly version: string };

/** 直前の実行の結果の行。 */
export type BimResultRow =
  | { readonly kind: 'committed'; readonly committed: BimCommitted; readonly stats: BimStats }
  | { readonly kind: 'empty'; readonly stats: BimStats }
  | { readonly kind: 'failed'; readonly error: ResultError; readonly retry: boolean }
  | { readonly kind: 'saveFailed'; readonly error: ResultError }
  | { readonly kind: 'exported'; readonly count: number; readonly skipped: number }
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
const isObject = (m: BimRecordMember): m is BimObject => m.kind === 'object';

/** つなぐの対象の数(§20.3.1)。 */
export const BIM_JOIN_RANGE = { min: 2, max: 20 } as const;

export class BimService {
  readonly #deps: BimServiceDeps;
  #generation = 0;
  #handle: number | null = null;
  /** #handle の写し。computed が開いているサイトの変わりに追従するために読む(#handle だけでは描いた時点の noSite のまま止まる)。 */
  readonly #handleSig = signal<number | null>(null);
  #run: BimRunPort | null = null;
  #view: BimViewPort | null = null;
  #reader: BimReaderView | null = null;
  /** 読んだ記録(未保存を重ねる前)。 */
  readonly #base = signal<BimRecordView>({ state: 'none' });
  readonly #pending = signal<readonly PendingOp[]>([]);
  /** 記録に属するファイルのバイト列の写し(名前 → バイト列)と、解いたメッシュ・読んだ印(名前 → 値。解けなければ null)。 */
  readonly #files = new Map<string, Uint8Array>();
  readonly #geometries = new Map<string, ObjectGeometry | null>();
  readonly #marks = new Map<string, BimMarks | null>();
  /** 写しの版(描き直しの computed が読む)。 */
  readonly #filesVersion = signal(0);
  /** 実行の種類(実行していなければ null)。 */
  readonly runKind = signal<BimRunJob['kind'] | null>(null);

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
  /** bim:load の unreadable(オブジェクトの ID → 理由)。 */
  readonly #loadUnreadable = signal<Readonly<Record<string, BimUnreadableReason>>>({});
  /** オブジェクト化の範囲と結果の行(当てはめの区画と別に持つ)。 */
  readonly objectRangeKind = signal<BimRangeKind | null>(null);
  readonly objectFloorIndex = signal<number | null>(null);
  readonly objectResult = signal<BimResultRow | null>(null);
  /** 選んだオブジェクトの印の入切(保存しない)。 */
  readonly markSwitch = signal<ObjectMarkSwitch>(ALL_MARKS_OFF);
  /** 分ける平面。 */
  readonly split = signal<BimSplitState | null>(null);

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
  /** 部材とオブジェクト(記録の members の並び)。 */
  readonly elements = computed<readonly BimRecordMember[]>(() => {
    const r = this.record();
    return r.state === 'ok' ? r.members : [];
  });
  /** 部材だけ。 */
  readonly members = computed<readonly BimMember[]>(() => this.elements().filter((m): m is BimMember => m.kind !== 'object'));
  /** オブジェクトだけ。 */
  readonly objects = computed<readonly BimObject[]>(() => this.elements().filter(isObject));
  /** 形を読めないオブジェクトの ID → 理由(bim:load の unreadable と、解けなかった・面の数が合わないもの)。 */
  readonly unreadable = computed<ReadonlyMap<string, BimUnreadableReason>>(() => {
    this.#filesVersion();
    const out = new Map<string, BimUnreadableReason>(Object.entries(this.#loadUnreadable()));
    for (const o of this.objects()) {
      if (out.has(o.id)) continue;
      const g = this.#geometries.get(o.mesh.file);
      const m = this.#marks.get(o.marks.file);
      if (g === null || m === null || (g !== undefined && m !== undefined && g.faces !== m.faces)) out.set(o.id, 'meshInvalid');
    }
    return out;
  });
  /** 保存に失敗した変更を持つ部材の ID。 */
  readonly unsavedIds = computed<ReadonlySet<string>>(() => new Set(this.#pending().filter((p) => p.failed).flatMap((p) => p.changes.map((c) => c.id))));
  readonly unsaved = computed(() => this.unsavedIds().size);
  readonly listed = computed(() => visibleMembers(this.elements(), this.filter(), this.sort()));
  readonly selectedMember = computed(() => this.members().find((m) => m.id === this.selected()) ?? null);
  readonly selectedObject = computed(() => this.objects().find((m) => m.id === this.selected()) ?? null);
  /** つなぐの対象(チェックした順のオブジェクト)。 */
  readonly joinTargets = computed<readonly BimObject[]>(() => {
    const byId = new Map(this.objects().map((o) => [o.id, o] as const));
    return [...this.checked()].map((id) => byId.get(id)).filter((o): o is BimObject => o !== undefined);
  });
  /** 「つなぐ」を押せるか: チェックがオブジェクトだけで 2〜20 個、却下と形を読めないものを含まない(§20.5.6)。 */
  readonly canJoin = computed(() => {
    const checked = this.checked();
    const targets = this.joinTargets();
    if (targets.length !== checked.size || targets.length < BIM_JOIN_RANGE.min || targets.length > BIM_JOIN_RANGE.max) return false;
    const unreadable = this.unreadable();
    return targets.every((o) => o.state !== 'rejected' && !unreadable.has(o.id));
  });
  /** 分ける平面の両側の頂点の数(平面が無い・メッシュが無ければ null)。 */
  readonly splitSides = computed<SplitSides | null>(() => {
    const sp = this.split();
    this.#filesVersion();
    if (sp === null) return null;
    const o = this.objects().find((x) => x.id === sp.objectId);
    const g = o === undefined ? undefined : this.#geometries.get(o.mesh.file);
    if (o === undefined || g === undefined || g === null) return null;
    const placed = placeGeometry(o.id, g, o.box.center, o.box.center);
    return countSides(placed.positions, o.box.center, sitePlane(o.box, sp));
  });
  /** オブジェクト化の範囲の箱。 */
  readonly objectRangeBox = computed<CropBox | null>(() => this.#rangeBoxOf(this.objectRangeKind(), this.objectFloorIndex()));
  readonly rangeBox = computed<CropBox | null>(() => this.#rangeBoxOf(this.rangeKind(), this.floorIndex()));

  #rangeBoxOf(kind: BimRangeKind | null, i: number | null): CropBox | null {
    if (kind === 'crop') return this.#deps.crop();
    if (kind === 'floor') {
      const floors = this.#deps.floors();
      const site = this.#deps.siteBox();
      return floors === null || site === null || i === null ? null : floorRangeBox(floors, i, site);
    }
    return null;
  }
  readonly running = computed(() => this.phase() === 'running' || this.phase() === 'cancelling');
  /** 「部材を当てはめる」を押せない理由(押せれば null)。 */
  readonly runBlock = computed<'noSite' | 'noRange' | 'unusable' | 'busy' | 'running' | 'saveFailed' | 'unreadable' | null>(() => {
    if (this.#handleSig() === null) return 'noSite';
    if (this.running()) return 'running';
    if (this.phase() === 'saveFailed') return 'saveFailed';
    if (this.#base().state === 'unreadable') return 'unreadable';
    const s = this.#deps.status();
    if (s === null || !s.bim.usable) return 'unusable';
    if (s.running !== null) return 'busy';
    return this.rangeBox() === null ? 'noRange' : null;
  });
  /** 「残りをオブジェクト化」を押せない理由(押せれば null。機能設計 §19.8.2・§19.8.7)。 */
  readonly objectRunBlock = computed<'noSite' | 'noRange' | 'unusable' | 'busy' | 'running' | 'saveFailed' | 'unreadable' | 'noMembers' | null>(() => {
    if (this.#handleSig() === null) return 'noSite';
    if (this.running()) return 'running';
    if (this.phase() === 'saveFailed') return 'saveFailed';
    if (this.#base().state === 'unreadable') return 'unreadable';
    const s = this.#deps.status();
    if (s === null || !s.bim.usable || !(s.bim.objects?.available ?? false)) return 'unusable';
    if (s.running !== null) return 'busy';
    const box = this.objectRangeBox();
    if (box === null) return 'noRange';
    return this.members().some((m) => m.state !== 'rejected' && membersNear(m, box)) ? null : 'noMembers';
  });
  /** つなぐ・分けるを押せない理由(推論の部品と実行の枠。§19.8.7)。 */
  readonly editBlock = computed<'noSite' | 'unusable' | 'busy' | 'running' | 'saveFailed' | 'unreadable' | null>(() => {
    if (this.#handleSig() === null) return 'noSite';
    if (this.running()) return 'running';
    if (this.phase() === 'saveFailed') return 'saveFailed';
    if (this.#base().state === 'unreadable') return 'unreadable';
    const s = this.#deps.status();
    if (s === null || !s.bim.usable || !(s.bim.objects?.available ?? false)) return 'unusable';
    return s.running !== null ? 'busy' : null;
  });
  readonly exportBlock = computed<'noSite' | 'unusable' | 'busy' | 'running' | 'unsaved' | null>(() => {
    if (this.#handleSig() === null) return 'noSite';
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
    this.#filesVersion();
    const unreadable = new Set(this.unreadable().keys());
    const geometries = new Map<string, ObjectGeometry>();
    const marks = new Map<string, BimMarks>();
    for (const o of this.objects()) {
      const g = this.#geometries.get(o.mesh.file);
      const m = this.#marks.get(o.marks.file);
      if (g !== undefined && g !== null && !unreadable.has(o.id)) geometries.set(o.id, g);
      if (m !== undefined && m !== null && !unreadable.has(o.id)) marks.set(o.id, m);
    }
    return {
      members: this.members().filter((m) => f.kinds.has(m.kind) && f.states.has(m.state)),
      objects: this.objects().filter((o) => f.kinds.has('object') && f.states.has(o.state)),
      geometries,
      marks,
      unreadable,
      markSwitch: this.markSwitch(),
      split: this.split(),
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
    this.#handleSig.set(handle);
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
    this.#loadUnreadable.set({});
    this.objectRangeKind.set(null);
    this.objectFloorIndex.set(null);
    this.objectResult.set(null);
    this.markSwitch.set(ALL_MARKS_OFF);
    this.split.set(null);
    this.#files.clear();
    this.#geometries.clear();
    this.#marks.clear();
    this.#filesVersion.update((v) => v + 1);
    this.#view?.clear();
  }

  /** 持っているファイルの名前(試験の読み取り)。 */
  fileNames(): string[] {
    return [...this.#files.keys()];
  }

  /** 解いたメッシュの名前(試験の読み取り)。 */
  decodedNames(): string[] {
    return [...this.#geometries.keys()];
  }

  /** 記録を読み直す(未保存の変更は残し、読んだ値に重ねる)。 */
  async reload(): Promise<void> {
    const handle = this.#handle;
    if (handle === null) return;
    const generation = this.#generation;
    const r = await this.#deps.bridge.bimLoad({ handle, known: [...this.#files.keys()].slice(0, BIM_LIMITS.known) });
    if (generation !== this.#generation || !r.ok) return;
    this.#base.set(viewOf(r.value));
    if (r.value.state === 'ok') {
      for (const [name, bytes] of Object.entries(r.value.files)) this.#files.set(name, bytes);
      this.#loadUnreadable.set(r.value.unreadable);
    } else this.#loadUnreadable.set({});
    await this.#syncFiles(generation);
    if (generation !== this.#generation) return;
    // 消えた部材の選択は外す。
    const ids = new Set(this.elements().map((m) => m.id));
    if (this.selected() !== null && !ids.has(this.selected()!)) this.select(null);
    this.checked.set(new Set([...this.checked()].filter((id) => ids.has(id))));
    const sp = this.split();
    if (sp !== null && !ids.has(sp.objectId)) this.split.set(null);
    this.redraw();
  }

  /** 記録から参照されなくなった名前の写しを捨て、まだ解いていないメッシュを解き、印を読む(§20.5.1)。 */
  async #syncFiles(generation: number): Promise<void> {
    const objects = this.objects();
    const referenced = new Set(objects.flatMap((o) => [o.mesh.file, o.marks.file]));
    for (const name of [...this.#files.keys()]) if (!referenced.has(name)) this.#files.delete(name);
    for (const name of [...this.#geometries.keys()]) if (!referenced.has(name)) this.#geometries.delete(name);
    for (const name of [...this.#marks.keys()]) if (!referenced.has(name)) this.#marks.delete(name);
    const decode = this.#deps.decodeGlb ?? decodeObjectGlb;
    for (const o of objects) {
      const glb = this.#files.get(o.mesh.file);
      if (glb !== undefined && !this.#geometries.has(o.mesh.file)) {
        const g = await decode(glb);
        if (generation !== this.#generation) return;
        this.#geometries.set(o.mesh.file, g);
      }
      const svm = this.#files.get(o.marks.file);
      if (svm !== undefined && !this.#marks.has(o.marks.file)) this.#marks.set(o.marks.file, parseMarks(svm));
    }
    this.#filesVersion.update((v) => v + 1);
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
    if (id !== this.selected()) {
      // 印の入切は選び直すと全部切に戻す(保存しない)。分ける平面は実行の間を除いて消す。
      this.markSwitch.set(ALL_MARKS_OFF);
      if (!this.running()) this.split.set(null);
    }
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

  setObjectRange(kind: BimRangeKind | null, floorIndex: number | null = null): void {
    this.objectRangeKind.set(kind);
    this.objectFloorIndex.set(kind === 'floor' ? floorIndex : null);
    this.redraw();
  }

  /** 印の 1 種類の入切。 */
  setMark(kind: keyof ObjectMarkSwitch, on: boolean): void {
    this.markSwitch.set({ ...this.markSwitch(), [kind]: on });
    this.redraw();
  }

  /** 選んだオブジェクトに分ける平面を出す(既定)。実行の間は変えない。 */
  startSplit(): boolean {
    const o = this.selectedObject();
    if (o === null || this.running() || this.unreadable().has(o.id)) return false;
    this.split.set({ objectId: o.id, ...DEFAULT_SPLIT_PLANE });
    this.redraw();
    return true;
  }

  /** 分ける平面を動かす・向きを変える(向きを変えると offset と angle を 0 に戻す。外接箱の中に切り詰める)。実行の間は変えない。 */
  setSplitPlane(patch: Partial<SplitPlaneState>): boolean {
    const sp = this.split();
    if (sp === null || this.running()) return false;
    const o = this.objects().find((x) => x.id === sp.objectId);
    if (o === undefined) return false;
    const base: SplitPlaneState = patch.orientation !== undefined && patch.orientation !== sp.orientation ? withOrientation(patch.orientation) : sp;
    const next = clampSplitPlane(o.box, { orientation: base.orientation, offset: patch.offset ?? base.offset, angle: patch.angle ?? base.angle });
    this.split.set({ objectId: sp.objectId, ...next });
    this.redraw();
    return true;
  }

  /** 分ける平面を消す(「やめる」)。 */
  cancelSplit(): void {
    if (this.running()) return;
    this.split.set(null);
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
  /** オブジェクトの名前を直す(null か空白だけは名前なし)。受け付けない値は理由を返し、送らない。 */
  async renameObject(id: string, name: string | null): Promise<string | null> {
    const o = this.objects().find((x) => x.id === id);
    if (o === undefined) return 'missing';
    const r = applyChange(o, { op: 'rename', name }, this.#deps.now());
    if (!r.ok) return r.reason;
    await this.#send([{ id, op: 'rename', name: r.member.kind === 'object' ? r.member.name : null, basis: o.changedAt }]);
    return null;
  }

  async change(id: string, op: BimOp, params?: BimParams): Promise<string | null> {
    const m = this.elements().find((x) => x.id === id);
    if (m === undefined) return 'missing';
    const r = applyChange(m, { op, ...(params === undefined ? {} : { params }) }, this.#deps.now());
    if (!r.ok) return r.reason;
    await this.#send([{ id, op, ...(params === undefined ? {} : { params }), basis: m.changedAt }]);
    return null;
  }

  /** まとめての操作。受けない部材を先に除いて 1 回の bim:update にする(全部除かれたら送らない)。返すのは送った件数。 */
  async bulk(ids: Iterable<string>, op: 'approve' | 'reject' | 'revert'): Promise<number> {
    const now = this.#deps.now();
    const byId = new Map(this.elements().map((m) => [m.id, m] as const));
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

  /** オブジェクト化の範囲の中の確定・却下のオブジェクトの数(押した後の確かめに出す)。 */
  confirmedObjectsInRange(): number {
    const box = this.objectRangeBox();
    if (box === null) return 0;
    return this.objects().filter((o) => o.state !== 'candidate' && objectInRange(o, box)).length;
  }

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
    return this.#start({ handle: this.#handle, range, labels, sources: this.#deps.site.volumeSources() });
  }

  /** 残りをオブジェクト化する(機能設計 §19.8.2)。 */
  async runObjects(): Promise<BimRunOutcome | null> {
    if (this.objectRunBlock() !== null || this.#handle === null) return null;
    const box = this.objectRangeBox();
    const kind = this.objectRangeKind();
    if (box === null || kind === null) return null;
    const confirmed = this.confirmedObjectsInRange();
    if (confirmed > 0 && this.#deps.confirmReplace !== undefined && !(await this.#deps.confirmReplace(confirmed))) return null;
    const range: BimRange = kind === 'crop' ? { kind: 'crop', box } : { kind: 'floor', floorIndex: this.objectFloorIndex()!, box };
    return this.#start({ handle: this.#handle, range, labels: [], sources: this.#deps.site.volumeSources(), job: { kind: 'objects' } });
  }

  /** チェックしたオブジェクトをつなぐ(チェックした順。§19.6.2)。 */
  async runJoin(): Promise<BimRunOutcome | null> {
    if (!this.canJoin() || this.editBlock() !== null || this.#handle === null) return null;
    const targets = this.joinTargets();
    const box = objectReadBox(targets);
    return this.#start({ handle: this.#handle, range: { kind: 'crop', box }, labels: [], sources: this.#deps.site.volumeSources(), job: { kind: 'join', ids: targets.map((o) => o.id) } });
  }

  /** 分ける平面で分ける(片側の頂点が 0 なら始めない。§19.6.3)。 */
  async runSplit(): Promise<BimRunOutcome | null> {
    const sp = this.split();
    const sides = this.splitSides();
    if (sp === null || sides === null || !sides.splittable || this.editBlock() !== null || this.#handle === null) return null;
    const o = this.objects().find((x) => x.id === sp.objectId);
    if (o === undefined) return null;
    const box = objectReadBox([o]);
    return this.#start({ handle: this.#handle, range: { kind: 'crop', box }, labels: [], sources: this.#deps.site.volumeSources(), job: { kind: 'split', id: o.id, plane: sitePlane(o.box, sp) } });
  }

  #start(input: BimRunInput): Promise<BimRunOutcome | null> {
    const generation = this.#generation;
    const run = this.#deps.createRun(input, () => {
      if (this.#run === run) this.progress.set(run.progress());
    }, this.#reader);
    this.#run = run;
    this.runKind.set(input.job?.kind ?? 'fit');
    this.#resultOf().set(null);
    this.phase.set('running');
    this.redraw();
    return this.#await(run, run.start(), generation);
  }

  /** 今の実行の種類の結果の行(当てはめは result、他は objectResult)。 */
  #resultOf(): typeof this.result {
    return this.runKind() === 'fit' || this.runKind() === null ? this.result : this.objectResult;
  }

  async #await(run: BimRunPort, p: Promise<BimRunOutcome>, generation: number): Promise<BimRunOutcome | null> {
    const outcome = await p;
    if (generation !== this.#generation || this.#run !== run) return outcome;
    const result = this.#resultOf();
    const edit = this.runKind() === 'join' || this.runKind() === 'split';
    switch (outcome.kind) {
      case 'committed':
        this.#run = null;
        this.phase.set('idle');
        result.set(outcome);
        // つなぐ・分けるの後は分ける平面とチェックを外す。
        if (edit) {
          this.split.set(null);
          this.checked.set(EMPTY_SET);
        }
        await this.reload();
        break;
      case 'empty':
        this.#run = null;
        this.phase.set('idle');
        result.set(outcome);
        break;
      case 'saveFailed':
        this.phase.set('saveFailed');
        result.set(outcome);
        break;
      case 'failed':
        // やり直せる失敗は BimRun を残す(「やり直す」は最初から)。
        if (!outcome.retry) this.#run = null;
        this.phase.set('idle');
        result.set(outcome);
        break;
      case 'cancelled':
        this.#run = null;
        this.phase.set('idle');
        break;
    }
    if (this.#run === null) this.runKind.set(null);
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
    const r = this.#resultOf()();
    if (run === null || r?.kind !== 'failed' || !r.retry) return null;
    this.#resultOf().set(null);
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
    this.#resultOf().set(null);
    this.runKind.set(null);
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
    const row: BimResultRow = r.ok ? { kind: 'exported', count: r.value.count, skipped: r.value.skipped ?? 0 } : { kind: 'exportFailed', error: r.error };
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

/** 部材の箱が範囲の箱を各辺 0.1 m 広げた箱(サイトの軸の外接)と交わるか(使う部材の見込み。正は main。機能設計 §19.4.2)。 */
function membersNear(m: BimMember, range: CropBox): boolean {
  const b = memberBox(m);
  const c = Math.abs(Math.cos(range.yaw));
  const s = Math.abs(Math.sin(range.yaw));
  const hx = (range.size[0] * c + range.size[1] * s) / 2 + 0.1;
  const hy = (range.size[0] * s + range.size[1] * c) / 2 + 0.1;
  const hz = range.size[2] / 2 + 0.1;
  return b.max[0] >= range.center[0] - hx && b.min[0] <= range.center[0] + hx && b.max[1] >= range.center[1] - hy && b.min[1] <= range.center[1] + hy && b.max[2] >= range.center[2] - hz && b.min[2] <= range.center[2] + hz;
}
