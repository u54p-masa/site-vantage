// マスクの一覧と編集(詳細設計 §73.4、統合の手順 4 の設計 §5.3)。プロジェクトのファイル(core の MaskProjectData)の区画の列を持ち、
// 区画の編集はスペースクリアの編集のセッションを客として借りる(§62.28)。保存はプロジェクトの全体の volumes を mask:save で書く。
// 触っていない区画は読んだ物をそのまま持ち続け、保存した区画も、形・名前・処理のうちセッションで変えた項目だけを置き換える(§73.4.4)。
// 機能の口(capabilities.mask)が偽のサイトでは IPC を 1 つも出さない(§73.4.2)。書き出しの状態と操作も持つ(§73.9)。
// パノラマの 2D マスクのセッション(MaskPanoSession)は、スペースクリアの「よそのセッション」の枠を借りる(§73.21・§62.28.7)。
import { computed, signal, type Signal, type Type, type WritableSignal } from '@angular/core';
import { defaultStrengthDeg, newMaskPanorama, resolveVolumePanorama, resolveVolumePointCloud, type CloudProcess, type Volume, type VolumePanorama, type VolumePanoramaMethod, type VolumePointCloud, newVolumeProcesses, type Mask2dPanorama, type Mask2dShape, type Point2 } from '../../shared/be-core.ts';
import type { InstanceView, SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { MaskPanoSave, MaskPanoValue, MaskPanoView } from '../../shared/mask-pano.ts';
import { centerOf, maskPanoDisplayName, nextMaskPanoNumber } from '../../shared/mask-pano-shape.ts';
import type { BundleKind, MaskExportEvent, MaskExportPhase, MaskExportTarget, MaskProjectView, MaskToolsStatus } from '../../shared/mask-api.ts';
import { applyMaskShape, maskEditTarget, maskShapeOf, newMaskVolume, sameMaskShape, type MaskShape } from '../../shared/mask-volume.ts';
import type { RightSectionId } from '../../shared/right-sections.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { nextHideName } from '../view/hide-volume.ts';
import { startCreateSession, startEditSession, type HideSession } from '../view/hide-volume-session.ts';
import { latLonTarget } from '../view/pano-mask-project.ts';
import type { HideGuest, HideGuestText, HideVolumeService } from './hide-volume.service.ts';
import { MASK_PANO_DRAFT_ID, MaskPanoSession, type MaskPanoStart } from './mask-pano-session.ts';
import type { PanoViewService } from './pano-view.service.ts';

export type MaskStatus = 'off' | 'loading' | 'none' | 'ready' | 'mismatch' | 'invalid' | 'error';

/** 一覧の行(§73.4.3)。shape が null は読めない形(一覧に出し、編集は押せない)。 */
export interface MaskRow {
  readonly id: string;
  readonly name: string;
  readonly shape: MaskShape | null;
  readonly panorama: VolumePanoramaMethod;
  readonly pointCloud: CloudProcess;
}

export type MaskNotice = { readonly kind: 'migrated' } | { readonly kind: 'saveFailed'; readonly reason: 'denied' | 'other' } | { readonly kind: 'unreadable'; readonly count: number };

/** 編集中の区画の処理の欄。 */
export interface MaskDraft {
  readonly panorama: VolumePanorama;
  readonly pointCloud: VolumePointCloud;
}

/** 書き出しの状態(§73.9.1)。warnings は CLI の注意の符号(届いた順)。running・done の format は入力の中身の種類(running が持ち、done へ写す。結果の行の文言と注記を替える。詳細設計 §75.2)。 */
export type MaskExportState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly phase: MaskExportPhase | null; readonly done: number; readonly total: number; readonly aborting: boolean; readonly format: BundleKind }
  | { readonly kind: 'done'; readonly outputName: string; readonly elapsedMs: number; readonly warnings: readonly string[]; readonly format: BundleKind }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string; readonly warnings: readonly string[] };

/** 上書きを確かめる対象(§73.9.2)。both は bundle とレポートの両方。 */
export type MaskOverwrite = 'bundle' | 'report' | 'both';

/**
 * アプリが上書きを確かめる対象(§73.9.2)。既にあるものが無ければ null。bundle が既にあり、保存のダイアログが確かめたと main が
 * 言うとき(confirmed)は聞かない(ダイアログと重ねて聞かない)。それ以外は既にあるものを全部挙げて聞く。
 */
export function maskOverwriteAsk(target: Pick<MaskExportTarget, 'existing' | 'confirmed'>): MaskOverwrite | null {
  const bundle = target.existing.includes('bundle');
  const report = target.existing.includes('report');
  if (!bundle && !report) return null;
  if (bundle && target.confirmed) return null;
  return bundle && report ? 'both' : bundle ? 'bundle' : 'report';
}

/** 「書き出し…」を押せない理由(§73.9.1)。 */
export type MaskExportBlock = 'notReady' | 'empty' | 'editing' | 'mask2dTarget' | 'running' | NonNullable<MaskToolsStatus['reason']>;

type MaskBridge = Pick<SiteVantageBridge, 'maskLoad' | 'maskSave' | 'maskReset' | 'maskTools' | 'maskExportPick' | 'maskExportStart' | 'maskExportAbort' | 'maskExportReveal' | 'maskExportOpen'>;

export interface MaskServiceDeps {
  readonly bridge: MaskBridge;
  readonly hide: Pick<HideVolumeService, 'canStart' | 'startGuest' | 'guest' | 'session' | 'viewShape' | 'startForeign' | 'endForeign'>;
  /** 既定の名前(N → 名前)。 */
  nameFor(n: number): string;
  /** まとめての削除の確認(count 件。確定で真)。 */
  confirmRemoveMany(count: number): Promise<boolean>;
  /** 「新しく始める」(空のプロジェクトで置き換える)の確認。 */
  confirmReset(): Promise<boolean>;
  /** 上書きの確認(what は上書きするもの、paths はその表示のためのパス。確定で真。§73.9.2)。 */
  confirmOverwrite(what: MaskOverwrite, paths: readonly string[]): Promise<boolean>;
  /** 「この bundle を開く」: main が足した行を、「bundle を開く」と同じ道で一覧に足して選ぶ(§73.9.2)。 */
  openInstance(row: InstanceView): Promise<void>;
  newId?(): string;
  /** 属性編集のモードに足す部品(客の attributes。§62.28.1)。無ければ null。 */
  readonly attributes?: Type<unknown> | null;
  /** パノラマの表示(無ければパノラマのマスクのセッションを始めない。§73.21)。 */
  readonly pano?: Pick<PanoViewService, 'kind' | 'current' | 'open' | 'panos'>;
  /** パノラマのマスクの操作パネルの中身(よそのセッションの body。§73.21.5)。無ければ null(宿は何も置かない)。 */
  readonly panoBody?: Type<unknown> | null;
  /** パノラマのマスクの文言(i18n の t。題と既定の名前)。無ければ鍵を返す。 */
  panoText?(key: string, params?: Record<string, string | number>): string;
}

/** 客の文言の鍵(§73.4.5)。5 つとも mask.editor.*。 */
export const MASK_TEXT_KEYS: Readonly<Record<HideGuestText, string>> = {
  titleCreate: 'mask.editor.titleCreate',
  titleEdit: 'mask.editor.titleEdit',
  guideBeforePlace: 'mask.editor.guide.beforePlace',
  pointsInsideOnly: 'mask.editor.pointDisplay.insideOnly',
  pointsHighlight: 'mask.editor.pointDisplay.highlight',
};

/** 操作パネルを埋め込む右の区画(詳細設計 §73.5.1)。 */
const MASK_SECTION: RightSectionId = 'mask';

/** 開いているサイト(follow の引数)。 */
interface MaskSite {
  readonly handle: number;
  readonly mask: boolean;
}

/** 客のセッションで直している区画(追加は id が null)。name・shape・draft は始めたときの値(保存で「触っていない」を見分ける)。 */
interface MaskEdit {
  readonly id: string | null;
  /** セッションを始めたときの名前(前後の空白を除く前の値)。 */
  readonly name: string;
  readonly shape: MaskShape | null;
  readonly draft: MaskDraft;
}

/**
 * パノラマの処理の欄を替えた値(bundle-editor の patchPanorama と同じ規則。§73.4.4)。色は小文字にそろえる。
 * 方式を変えたとき、強さが前の方式の既定のままで、同じ patch で強さを渡していなければ、新しい方式の既定に替える。
 */
export function patchMaskPanorama(current: VolumePanorama, patch: Partial<VolumePanorama>): VolumePanorama {
  const next: { -readonly [K in keyof VolumePanorama]: VolumePanorama[K] } = { ...current, ...patch };
  if (patch.method !== undefined && patch.method !== current.method && patch.strengthDeg === undefined) {
    const strength = current.strengthDeg ?? defaultStrengthDeg(current.method);
    if (strength === defaultStrengthDeg(current.method)) next.strengthDeg = defaultStrengthDeg(patch.method);
  }
  if (patch.fillColor !== undefined) next.fillColor = patch.fillColor.toLowerCase();
  return next;
}

/** 点群の処理の欄を替えた値(bundle-editor の patchPointCloud と同じ規則。色は小文字にそろえる。§73.4.4)。 */
export function patchMaskPointCloud(current: VolumePointCloud, patch: Partial<VolumePointCloud>): VolumePointCloud {
  return patch.fillColor === undefined ? { ...current, ...patch } : { ...current, ...patch, fillColor: patch.fillColor.toLowerCase() };
}

/** start から now で変わった項目だけを orig に当てる(変わらなければ orig のまま)。 */
function patchChanged<T extends object>(orig: T, start: object, now: object): T {
  const before = start as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(now)) if (v !== before[k]) patch[k] = v;
  return Object.keys(patch).length === 0 ? orig : { ...orig, ...patch };
}

/** 処理の欄の値(core の既定・解決の値を、区画の処理の形の写しにする)。 */
function draftOf(p: Pick<VolumePanorama, 'method' | 'strengthDeg' | 'fillColor'>, c: Pick<VolumePointCloud, 'method' | 'strengthCm' | 'fillColor'>): MaskDraft {
  const panorama = resolveVolumePanorama(p);
  const pointCloud = resolveVolumePointCloud(c);
  return {
    panorama: { method: panorama.method, strengthDeg: panorama.strengthDeg, fillColor: panorama.fillColor },
    pointCloud: { method: pointCloud.method, strengthCm: pointCloud.strengthCm, fillColor: pointCloud.fillColor },
  };
}

/** 保存の失敗の理由(読み取りプロセスの denied は main で forbidden になる。§73.2.4)。 */
const saveFailed = (kind: string): MaskNotice => ({ kind: 'saveFailed', reason: kind === 'forbidden' ? 'denied' : 'other' });

/** 追加のセッションで置いた(まだ保存していない)区画の、プレビューの間だけの id(§73.14.4)。保存のときは newId の id を使う。 */
export const MASK_DRAFT_VOLUME_ID = 'sv-mask-draft';

/** 区画の列が同じか(要素ごとに同じ参照か、同じ中身。§73.14.4)。 */
export function sameMaskVolumes(a: readonly Volume[], b: readonly Volume[]): boolean {
  return a === b || (a.length === b.length && a.every((v, i) => v === b[i] || JSON.stringify(v) === JSON.stringify(b[i])));
}

export class MaskService {
  readonly #deps: MaskServiceDeps;
  readonly #guest: HideGuest;
  #site: MaskSite | null = null;
  /** 読み直しの世代(follow と reset で進める。古い応えを捨てる)。 */
  #generation = 0;
  #edit: MaskEdit | null = null;
  /** 書き込みの列(mask:save・mask:reset を 1 つずつ順に流す。§73.4.4)。 */
  #queue: Promise<unknown> = Promise.resolve();

  readonly #status = signal<MaskStatus>('off');
  readonly status: Signal<MaskStatus> = this.#status.asReadonly();
  readonly #path = signal<string | null>(null);
  /** 表示のためのプロジェクトのファイルのパス。 */
  readonly path: Signal<string | null> = this.#path.asReadonly();
  readonly #volumes = signal<readonly Volume[]>([]);
  /** プロジェクトの区画(読んだ物をそのまま持つ)。 */
  readonly volumes: Signal<readonly Volume[]> = this.#volumes.asReadonly();
  readonly rows: Signal<readonly MaskRow[]> = computed(() => this.#volumes().map((v) => ({ id: v.id, name: v.name, shape: maskShapeOf(v), panorama: v.panorama.method, pointCloud: v.pointCloud.method })));
  readonly #masks2d = signal<readonly MaskPanoView[]>([]);
  /** パノラマの 2D のマスク(保存した値。target を除き、imageId は main が引いた値。§73.18.1)。 */
  readonly masks2d: Signal<readonly MaskPanoView[]> = this.#masks2d.asReadonly();
  /** 2D のマスクの件数(区画の下の件数の行と、書き出しの「空」の判定が読む)。 */
  readonly masks2dCount: Signal<number> = computed(() => this.#masks2d().length);
  readonly #mismatch = signal<readonly string[]>([]);
  /** 合わなかった項目(status が mismatch のとき)。 */
  readonly mismatch: Signal<readonly string[]> = this.#mismatch.asReadonly();
  readonly #invalidCode = signal<string | null>(null);
  readonly invalidCode: Signal<string | null> = this.#invalidCode.asReadonly();
  readonly #notice = signal<MaskNotice | null>(null);
  readonly notice: Signal<MaskNotice | null> = this.#notice.asReadonly();
  readonly #outlined = signal<ReadonlySet<string>>(new Set());
  /** 輪郭を出す区画の ID(保存しない)。 */
  readonly outlined: Signal<ReadonlySet<string>> = this.#outlined.asReadonly();
  readonly #hoverId = signal<string | null>(null);
  readonly hoverId: Signal<string | null> = this.#hoverId.asReadonly();
  readonly #draft = signal<MaskDraft | null>(null);
  /** 編集中の区画の処理の欄(客のセッションの間だけ)。 */
  readonly draft: Signal<MaskDraft | null> = this.#draft.asReadonly();
  /** 編集中か(客が自分)。 */
  readonly editing: Signal<boolean>;
  /** 編集中の区画の id(追加のセッションは MASK_DRAFT_VOLUME_ID。編集していなければ null。重ね表示の色が読む。§73.15.2)。 */
  readonly editingId: Signal<string | null>;
  /** 書き出しの間の錠(running の間だけ真。§73.9.1)。 */
  readonly locked: WritableSignal<boolean> = signal(false);
  readonly #tools = signal<MaskToolsStatus | null>(null);
  /** 書き出しの道具の確かめ(mask が真のサイトを最初に開いたときに 1 度引く。引けるまでは null)。 */
  readonly tools: Signal<MaskToolsStatus | null> = this.#tools.asReadonly();
  #toolsAsked = false;
  readonly #toolsFailed = signal(false);
  /** 道具の確かめの IPC が失敗・reject した(tools() は null のまま。プレビューと数え上げの block が unavailable にする。§73.13.2)。確かめ直す間と通った後は偽。 */
  readonly toolsFailed: Signal<boolean> = this.#toolsFailed.asReadonly();
  readonly #exportState = signal<MaskExportState>({ kind: 'idle' });
  readonly exportState: Signal<MaskExportState> = this.#exportState.asReadonly();
  /** 出力先を選ぶ・上書きを確かめる間(exportRun の始めから maskExportStart の応えまで)。 */
  readonly #starting = signal(false);
  /** running の間に届いた注意の符号。 */
  #warnings: string[] = [];
  /** running に入った回数(取り消しの失敗を、同じ書き出しのときだけ戻すため)。 */
  #exportSeq = 0;
  /** 「書き出し…」を押せない理由(押せれば null。§73.9.1)。 */
  readonly exportBlock: Signal<MaskExportBlock | null>;
  /** 追加・編集・削除を始められるか(status が none か ready、hide.canStart() が真、書き出しの錠が無い。§73.9.1)。 */
  readonly canEdit: Signal<boolean>;
  /**
   * 保存してある区画に、今のセッションの形と属性を当てたもの(追加のセッションで置いた区画を含む。§73.14.4)。プレビューが読む。
   * セッションが無ければ volumes と同じ参照。セッションの間は、中身が前と同じなら前の参照のまま(名前・選んだ頂点だけの変更では、読む側の effect を起こさない)。
   */
  readonly effectiveVolumes: Signal<readonly Volume[]>;
  readonly #panoSession = signal<MaskPanoSession | null>(null);
  /** パノラマの 2D マスクのセッション(無ければ null。§73.21)。 */
  readonly panoSession: Signal<MaskPanoSession | null> = this.#panoSession.asReadonly();
  /** 保存した 2D のマスクに、セッションの途中の形と処理を当てたもの(追加は MASK_PANO_DRAFT_ID で末尾に足す)。プレビューと塗りが読む(§73.21.4)。セッションが無ければ masks2d と同じ参照。 */
  readonly effectiveMasks2d: Signal<readonly MaskPanoView[]> = computed(() => this.#effectiveMasks2d());

  constructor(deps: MaskServiceDeps) {
    this.#deps = deps;
    this.#guest = {
      key: 'mask',
      section: MASK_SECTION,
      textKeys: MASK_TEXT_KEYS,
      attributes: deps.attributes ?? null,
      save: (session) => this.#save(session),
      ended: () => this.#ended(),
    };
    this.editing = computed(() => deps.hide.guest() === this.#guest);
    this.editingId = computed(() => {
      if (!this.editing()) return null;
      const s = deps.hide.session();
      return s === null ? null : (s.targetId ?? MASK_DRAFT_VOLUME_ID);
    });
    // 中身が前と同じなら前の参照を返す(セッションが無いときは volumes そのもの)。
    let last: readonly Volume[] = [];
    this.effectiveVolumes = computed(() => {
      const next = this.#effectiveVolumes();
      if (next !== this.#volumes() && sameMaskVolumes(next, last)) return last;
      last = next;
      return next;
    });
    this.canEdit = computed(() => {
      const s = this.#status();
      return (s === 'none' || s === 'ready') && deps.hide.canStart() && !this.#busy();
    });
    this.exportBlock = computed<MaskExportBlock | null>(() => {
      const s = this.#status();
      if (s !== 'none' && s !== 'ready') return 'notReady';
      if (this.#volumes().length === 0 && this.#masks2d().length === 0) return 'empty';
      if (this.editing() || this.#panoSession() !== null) return 'editing';
      // パノラマが見つからないマスク(imageId が null)は書き出しが当てられない(§73.18.5)。
      if (this.#masks2d().some((m) => m.imageId === null)) return 'mask2dTarget';
      if (this.#starting() || this.#exportState().kind === 'running') return 'running';
      const tools = this.#tools();
      if (tools !== null && !tools.ok) return tools.reason ?? 'nodeNotFound';
      return null;
    });
  }

  /**
   * 書き込みを止める間か(§73.9.1): running の錠(locked)に加え、出力先を選ぶ・上書きを確かめる間(#starting)も含める。
   * main の exportStart がプロジェクトのファイルを読むので、その前後に保存・削除・置き換えを走らせない。
   */
  #busy(): boolean {
    return this.locked() || this.#starting();
  }

  /** 開いているサイトが変わった(§73.4.2)。mask が偽か null なら off にして IPC を出さない。同じ handle・mask なら何もしない。 */
  follow(site: MaskSite | null): void {
    const cur = this.#site;
    if (cur === site || (cur !== null && site !== null && cur.handle === site.handle && cur.mask === site.mask)) return;
    this.#site = site;
    // パノラマのマスクのセッションは保存せずに終える(hide.follow も同じ契機で cancel を呼ぶ。§73.21)。
    this.#panoSession()?.cancel();
    this.#outlined.set(new Set());
    this.#hoverId.set(null);
    // サイトが替わる前に main が書き出しを止めている(§73.8.5)。後から届く出来事は running でないので捨てる。
    this.#setExport({ kind: 'idle' });
    if (site !== null && site.mask) this.#askTools();
    this.#reload();
  }

  /** 道具の確かめが失敗していれば引き直す(「もう一度試す」。§73.13.3)。mask が真のサイトで、確かめが済んでいないときだけ。 */
  retryTools(): void {
    if (this.#site?.mask !== true || this.#tools() !== null || !this.#toolsFailed()) return;
    this.#askTools();
  }

  /** 書き出しの道具を 1 度だけ引く(失敗・reject なら toolsFailed を真にし、次の follow か retryTools で引き直す)。 */
  #askTools(): void {
    if (this.#toolsAsked) return;
    this.#toolsAsked = true;
    this.#toolsFailed.set(false);
    const failed = (): void => {
      this.#toolsAsked = false;
      this.#toolsFailed.set(true);
    };
    this.#deps.bridge.maskTools().then((r) => {
      if (r.ok) this.#tools.set(r.value);
      else failed();
    }, failed);
  }

  /** 読み直す(世代を進め、前の値を消す)。mask が偽のサイト・閉じている間は off。 */
  #reload(): Promise<void> {
    const generation = ++this.#generation;
    this.#volumes.set([]);
    this.#path.set(null);
    this.#masks2d.set([]);
    this.#mismatch.set([]);
    this.#invalidCode.set(null);
    this.#notice.set(null);
    const site = this.#site;
    if (site === null || !site.mask) {
      this.#status.set('off');
      return Promise.resolve();
    }
    this.#status.set('loading');
    // 応えが Result の失敗でも、約束そのものの失敗(bridge の reject)でも error にする(loading のまま残さない)。
    return this.#deps.bridge.maskLoad(site.handle).then(
      (r) => {
        if (generation !== this.#generation) return;
        if (!r.ok) this.#status.set('error');
        else this.#apply(r.value);
      },
      () => {
        if (generation === this.#generation) this.#status.set('error');
      },
    );
  }

  /** 「読み直す」(区画の error の行。§73.5.3)。mask が真のサイトを開いていて、編集中・書き出しの間でなければ、follow と同じく読み直す。 */
  reload(): void {
    const site = this.#site;
    if (site === null || !site.mask || this.editing() || this.#panoSession() !== null || this.#busy()) return;
    this.#outlined.set(new Set());
    this.#hoverId.set(null);
    void this.#reload();
  }

  #apply(view: MaskProjectView): void {
    this.#path.set(view.path);
    switch (view.kind) {
      case 'none':
        break;
      case 'ready': {
        this.#volumes.set(view.volumes);
        this.#masks2d.set(view.masks2d);
        // 読めない形の件数を先に知らせる(編集を押せない行があるため)。無ければ読み替えたこと。
        const unreadable = this.rows().filter((r) => r.shape === null).length;
        this.#notice.set(unreadable > 0 ? { kind: 'unreadable', count: unreadable } : view.migrated ? { kind: 'migrated' } : null);
        break;
      }
      case 'mismatch':
        this.#mismatch.set(view.fields);
        break;
      case 'invalid':
        this.#invalidCode.set(view.code);
        break;
    }
    this.#status.set(view.kind);
  }

  // ---- セッション ----

  /** 追加のセッションを始める(at が null なら置く前。§73.4.4)。名前は今の名前に無い最小の N、処理は core の既定。 */
  startCreate(at: Vec3 | null, normal: Vec3 | null = null): void {
    if (!this.canEdit()) return;
    const name = nextHideName(this.#volumes().map((v) => v.name), this.#deps.nameFor);
    const processes = newVolumeProcesses();
    this.#begin({ id: null, name, shape: null, draft: draftOf(processes.panorama, processes.pointCloud) }, startCreateSession(name, at, normal));
  }

  /** 編集のセッションを始める(読めない形の区画は何もしない)。処理の欄は省いた強さと色を core の既定で埋めた値。 */
  startEdit(id: string): void {
    const v = this.#volumes().find((x) => x.id === id);
    const shape = v === undefined ? null : maskShapeOf(v);
    if (v === undefined || shape === null || !this.canEdit()) return;
    this.#begin({ id, name: v.name, shape, draft: draftOf(v.panorama, v.pointCloud) }, startEditSession(maskEditTarget(id, v.name, shape)));
  }

  #begin(edit: MaskEdit, session: HideSession): void {
    if (!this.#deps.hide.startGuest(this.#guest, session)) return;
    this.#edit = edit;
    this.#draft.set(edit.draft);
  }

  /** パノラマの処理の欄を替える(patchMaskPanorama の規則)。 */
  setPanorama(patch: Partial<VolumePanorama>): void {
    const d = this.#draft();
    if (d !== null) this.#draft.set({ ...d, panorama: patchMaskPanorama(d.panorama, patch) });
  }

  /** 点群の処理の欄を替える(patchMaskPointCloud の規則)。 */
  setPointCloud(patch: Partial<VolumePointCloud>): void {
    const d = this.#draft();
    if (d !== null) this.#draft.set({ ...d, pointCloud: patchMaskPointCloud(d.pointCloud, patch) });
  }

  /** 客の save(§73.4.4)。成功したら volumes を替えて真。失敗は notice に saveFailed を入れて偽(volumes は変えない)。 */
  async #save(session: HideSession): Promise<boolean> {
    const site = this.#site;
    const edit = this.#edit;
    const draft = this.#draft();
    const shape = session.shape;
    const status = this.#status();
    /* v8 ignore next -- 客のセッションは saveBlock が null のときだけ保存へ来る(形がある)。edit と draft は始めたときに入れる */
    if (shape === null || edit === null || draft === null) return false;
    if (site === null || !site.mask || (status !== 'none' && status !== 'ready')) {
      this.#notice.set(saveFailed('other'));
      return false;
    }
    // 名前に触っていなければ(始めたときの名前のまま)、元の名前を残す(前後の空白を持つ名前を書き換えない)。
    const name = session.name === edit.name ? null : session.name.trim();
    const id = edit.id === null ? (this.#deps.newId?.() ?? crypto.randomUUID()) : null;
    // 列は書き始めるときの volumes から作る(前の書き込みの結果に重ねる。§73.4.4)。
    return this.#write(site, (list) => {
      if (id !== null) return [...list, newMaskVolume(id, name ?? edit.name.trim(), shape, draft)];
      const target = list.find((v) => v.id === edit.id);
      if (target === undefined) {
        this.#notice.set(saveFailed('other'));
        return null;
      }
      const updated = this.#updated(target, edit, name, shape, draft);
      return list.map((v) => (v.id === edit.id ? updated : v));
    });
  }

  /** effectiveVolumes の中身(§73.14.4)。名前はセッションの値を当てない(プレビューに使わない)。 */
  #effectiveVolumes(): readonly Volume[] {
    const volumes = this.#volumes();
    const draft = this.#draft();
    if (!this.editing()) return volumes;
    const shape = this.#deps.hide.session()?.shape ?? null;
    const edit = this.#edit;
    if (shape === null || edit === null || draft === null) return volumes;
    if (edit.id === null) return [...volumes, newMaskVolume(MASK_DRAFT_VOLUME_ID, edit.name, shape, draft)];
    return volumes.map((v) => (v.id === edit.id ? this.#updated(v, edit, null, shape, draft) : v));
  }

  /** 直した区画: 名前は直したときだけ(name が null は触っていない)、形は始めたときと違うときだけ、処理は変わった項目だけを当てる(§73.4.4)。 */
  #updated(target: Volume, edit: MaskEdit, name: string | null, shape: MaskShape, draft: MaskDraft): Volume {
    let v = name === null || name === target.name ? target : { ...target, name };
    if (edit.shape === null || !sameMaskShape(edit.shape, shape)) v = applyMaskShape(v, shape);
    const panorama = patchChanged(target.panorama, edit.draft.panorama, draft.panorama);
    const pointCloud = patchChanged(target.pointCloud, edit.draft.pointCloud, draft.pointCloud);
    if (panorama !== target.panorama || pointCloud !== target.pointCloud) v = { ...v, panorama, pointCloud };
    return v;
  }

  /**
   * 書き込みを 1 つずつ順に流す(§73.4.4)。前の書き込みの応えを待ってから run を始める。前の失敗は次を止めない。
   * 書き込みが重なったとき、古い写しから作った列で前の書き込みを上書きしないため。
   */
  #enqueue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(run);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  /**
   * 列を書く(順に流す)。build は書き始めるときの volumes から列を作る(null なら書かずに偽)。
   * 待つ間・書き始める前に読み直し(サイトの切り替え・reset)が走ったら捨てて偽。失敗(reject を含む)は notice に saveFailed を入れて偽。成功したら volumes を替え(none なら ready にする)、輪郭を残る区画に絞る。
   */
  #write(site: MaskSite, build: (list: readonly Volume[]) => readonly Volume[] | null, panoNext?: (list: readonly MaskPanoView[]) => readonly MaskPanoSave[] | null): Promise<boolean> {
    const generation = this.#generation;
    return this.#enqueue(async () => {
      if (generation !== this.#generation) return false;
      const status = this.#status();
      if (status !== 'none' && status !== 'ready') return false;
      const next = build(this.#volumes());
      if (next === null) return false;
      // 約束そのものの失敗(bridge の reject)も、Result の失敗と同じく saveFailed(other)にする(黙って何もしない姿にしない)。
      // 2D のマスクは書き始めるときの値から作る(前の書き込みの結果に重ねる。§73.18.3)。渡されなければ今の値をそのまま書き戻す。null なら書かずに偽。
      const masks2d = panoNext === undefined ? this.#masks2d() : panoNext(this.#masks2d());
      if (masks2d === null) return false;
      const r = await this.#deps.bridge.maskSave(site.handle, next, masks2d).catch(() => null);
      if (generation !== this.#generation) return false;
      if (r === null || !r.ok) {
        this.#notice.set(saveFailed(r === null ? 'other' : r.error.kind));
        return false;
      }
      if (status === 'none') this.#status.set('ready');
      // 読んだ(知っている)id の imageId は、前の値を保つ(main は読んだ target を使い、送られた imageId は見ないため)。
      const known = new Map(this.#masks2d().map((m) => [m.id, m.imageId]));
      this.#masks2d.set(masks2d.map((m) => (known.has(m.id) ? { ...m, imageId: known.get(m.id)! } : m)));
      this.#applySaved(next);
      return true;
    });
  }

  /**
   * パノラマの 2D のマスクの列を保存する(§73.18.3)。3D の区画は volumes(省けば今の保存した値のまま)を一緒に送り、ファイルは 1 回で書く。
   * next・volumes が関数なら、書き始めるときの保存した値から作る(前の書き込みの結果に重ねる。セッションの保存とまとめての削除が使う)。
   * next が null を返せば書かずに偽で notice に saveFailed を入れる。失敗(main の確かめの断り・書けない)も notice に saveFailed を入れて偽。
   * 成功したら masks2d(と volumes)を当てる。
   */
  savePano(
    next: readonly MaskPanoSave[] | ((list: readonly MaskPanoView[]) => readonly MaskPanoSave[] | null),
    volumes?: readonly Volume[] | ((list: readonly Volume[]) => readonly Volume[]),
  ): Promise<boolean> {
    const site = this.#site;
    if (site === null || !site.mask || this.#busy()) return Promise.resolve(false);
    const build = (list: readonly Volume[]): readonly Volume[] => (volumes === undefined ? list : typeof volumes === 'function' ? volumes(list) : volumes);
    return this.#write(site, build, (list) => {
      const out = typeof next === 'function' ? next(list) : next;
      if (out === null) this.#notice.set(saveFailed('other'));
      return out;
    });
  }

  /** 書けた列を当てる。 */
  #applySaved(next: readonly Volume[]): void {
    // 保存の失敗の知らせだけを消す(読み替え・読めない形の知らせは残す)。
    if (this.#notice()?.kind === 'saveFailed') this.#notice.set(null);
    this.#volumes.set(next);
    // 輪郭とホバーは 3D の区画とパノラマのマスクの両方の id を持つ(§73.24.3)。残る id に絞る。
    const ids = this.#knownIds();
    const cur = this.#outlined();
    if ([...cur].some((id) => !ids.has(id))) this.#outlined.set(new Set([...cur].filter((id) => ids.has(id))));
    if (this.#hoverId() !== null && !ids.has(this.#hoverId()!)) this.#hoverId.set(null);
  }

  /** 客の ended: 処理の欄を消す。 */
  #ended(): void {
    this.#edit = null;
    this.#draft.set(null);
  }

  /** 客のセッションで直している区画の ID(追加・セッション無しは null)。 */
  #editingId(): string | null {
    return this.editing() ? (this.#edit?.id ?? null) : null;
  }

  // ---- パノラマの 2D マスクのセッション(§73.21) ----

  #panoText(key: string, params?: Record<string, string | number>): string {
    return this.#deps.panoText?.(key, params) ?? key;
  }

  /** 今のパノラマの imageId(パノラマの表示でなければ null)。 */
  #currentPano(): number | null {
    const pano = this.#deps.pano;
    if (pano === undefined || pano.kind() !== 'pano') return null;
    return pano.current()?.imageId ?? null;
  }

  /** そのパノラマへ移り、center を向く。既に今のパノラマで center が無ければ開き直さない。 */
  #openPano(imageId: number, center: Point2 | null): Promise<boolean> {
    const pano = this.#deps.pano;
    if (pano === undefined) return Promise.resolve(false);
    if (center === null && this.#currentPano() === imageId) return Promise.resolve(true);
    const pose = pano.panos().find((p) => p.imageId === imageId);
    return pano.open(imageId, pose === undefined || center === null ? {} : { target: latLonTarget(pose, center) });
  }

  /**
   * 追加のセッションを始める(§73.21.1)。パノラマの表示でない・canEdit が偽なら偽。名前は「パノラマのマスク N」(N は今の名前と、名前の無いマスクの
   * 表示の名前に無い最小の正の整数)、処理は core の newMaskPanorama()。描く先は 1 つ目の点で決める。
   */
  startPanoCreate(kind: 'rect' | 'polygon'): boolean {
    if (!this.canEdit() || this.#currentPano() === null) return false;
    const prefix = this.#panoText('mask.pano.defaultName', { n: '' });
    const names = this.#masks2d().map((m, i) => maskPanoDisplayName(i, m.mask.name, (k, p) => this.#panoText(k, p)));
    const name = this.#panoText('mask.pano.defaultName', { n: nextMaskPanoNumber(names, prefix) });
    return this.#beginPano({ kind: 'create', id: null, tool: kind, name, shape: null, panorama: newMaskPanorama() as Mask2dPanorama, imageId: null });
  }

  /**
   * 編集のセッションを始める(§73.21.1)。描く先のパノラマが今のパノラマでなければ、そこへ移って形の中心を向いてから始める。
   * 見つからない(imageId が null)・開けない・始められなければ偽。名前の欄は表示の名前(名前の無いマスクは「パノラマのマスク N」)。
   */
  async startPanoEdit(id: string): Promise<boolean> {
    const index = this.#masks2d().findIndex((m) => m.id === id);
    const m = this.#masks2d()[index];
    if (m === undefined || m.imageId === null || !this.canEdit() || this.#deps.pano === undefined) return false;
    const imageId = m.imageId;
    const generation = this.#generation;
    if (this.#currentPano() !== imageId && !(await this.#openPano(imageId, centerOf(m.mask.shape)))) return false;
    // 開く間に読み直した・ほかのセッションを始めた・マスクが替わったら始めない。
    if (generation !== this.#generation || this.#masks2d()[index] !== m || !this.canEdit()) return false;
    const name = maskPanoDisplayName(index, m.mask.name, (k, p) => this.#panoText(k, p));
    return this.#beginPano({ kind: 'edit', id, tool: m.mask.shape.type, name, shape: m.mask.shape, panorama: m.mask.panorama, imageId });
  }

  #beginPano(start: MaskPanoStart): boolean {
    const session = new MaskPanoSession(
      start,
      {
        title: computed(() => this.#panoText(start.kind === 'create' ? 'mask.pano.titleCreate' : 'mask.pano.titleEdit')),
        body: this.#deps.panoBody ?? null,
        currentImageId: () => this.#currentPano(),
        open: (imageId, center) => void this.#openPano(imageId, center),
        save: (s) => this.#savePanoSession(s),
        end: (s) => {
          if (this.#panoSession() === s) this.#panoSession.set(null);
          this.#deps.hide.endForeign(s);
        },
      },
      (current, patch) => patchMaskPanorama(current, patch) as Mask2dPanorama,
    );
    if (!this.#deps.hide.startForeign(session)) return false;
    this.#panoSession.set(session);
    return true;
  }

  /** 表示しているパノラマが替わった(app.config.ts の effect が PanoViewService.kind・current の替わりで呼ぶ。§73.21.2)。 */
  panoMoved(): void {
    this.#panoSession()?.panoChanged();
  }

  /** セッションの値を読んだ値へ当てたマスク(追加は新しい値。§73.21.3)。名前は触ったときだけ、形は替えたときだけ、処理は変わった項目だけを当てる。 */
  #panoValue(s: MaskPanoSession, orig: MaskPanoValue | null, id: string, shape: Mask2dShape, forSave: boolean): MaskPanoValue {
    if (orig === null) {
      // 追加の名前は書く(プレビューと塗りの間は名前を使わないので省く)。
      return forSave ? { id, name: s.name().trim(), shape, panorama: s.panorama() } : { id, shape, panorama: s.panorama() };
    }
    let v: MaskPanoValue = orig;
    // 名前は前後の空白を除いて比べる(表示の名前に空白だけを足しても、名前の無いマスクに表示の名前を書かない)。
    if (forSave && s.name().trim() !== s.start.name.trim()) v = { ...v, name: s.name().trim() };
    if (shape !== s.start.shape) v = { ...v, shape };
    const panorama = patchChanged(orig.panorama, s.start.panorama, s.panorama());
    if (panorama !== orig.panorama) v = { ...v, panorama };
    return v;
  }

  /** effectiveMasks2d の中身。 */
  #effectiveMasks2d(): readonly MaskPanoView[] {
    const list = this.#masks2d();
    const s = this.#panoSession();
    const shape = s?.shape() ?? null;
    if (s === null || shape === null) return list;
    if (s.start.id === null) return [...list, { id: MASK_PANO_DRAFT_ID, mask: this.#panoValue(s, null, MASK_PANO_DRAFT_ID, shape, false), imageId: s.imageId() }];
    return list.map((m) => (m.id === s.start.id ? { ...m, mask: this.#panoValue(s, m.mask, m.id, shape, false) } : m));
  }

  /**
   * セッションの保存(§73.21.3)。追加は末尾に足し、編集は同じ id の行を置き換える。列は書き始めるときの保存した値から作る
   * (まとめての削除の書き込みを待つ間に押しても、消したマスクを戻さない)。対象が消えていれば書かずに偽。
   */
  #savePanoSession(s: MaskPanoSession): Promise<boolean> {
    const shape = s.shape();
    /* v8 ignore next -- saveBlock が null なら形がある */
    if (shape === null) return Promise.resolve(false);
    if (s.start.id === null) {
      const id = this.#deps.newId?.() ?? crypto.randomUUID();
      const value = this.#panoValue(s, null, id, shape, true);
      const imageId = s.imageId();
      return this.savePano((list) => [...list, { id, mask: value, imageId }]);
    }
    const editId = s.start.id;
    return this.savePano((list) => {
      if (!list.some((m) => m.id === editId)) return null;
      return list.map((m) => (m.id === editId ? { ...m, mask: this.#panoValue(s, m.mask, m.id, shape, true) } : m));
    });
  }

  // ---- 一覧 ----

  /**
   * まとめての削除(§73.4.3・§73.24.3)。ids は 3D の区画とパノラマのマスクの id を混ぜてよい。編集中の区画と、セッションで直しているパノラマのマスクは外す。
   * 確認は両方を合わせた数で 1 回聞き、真なら残りを savePano の 1 回の mask:save で書いて真(両方の列を書き始めるときの値から作る)。
   * パノラマのマスクを消さないときは、2D のマスクを今の値のまま書き戻す。
   */
  async removeMany(ids: readonly string[]): Promise<boolean> {
    const site = this.#site;
    const status = this.#status();
    if (site === null || !site.mask || (status !== 'none' && status !== 'ready') || this.#busy()) return false;
    const set = new Set(ids);
    const targets = this.#removable(set);
    if (targets.length === 0) return false;
    const generation = this.#generation;
    if (!(await this.#deps.confirmRemoveMany(targets.length))) return false;
    // 確認を待つ間に読み直した・書き出しを始めたら消さない。編集を始めた区画・マスクは消さない。
    if (generation !== this.#generation || this.#busy()) return false;
    const drop = new Set(this.#removable(new Set(targets)));
    if (drop.size === 0) return false;
    // 2D のマスクも書き始めるときの列から除く(消さないマスクは読んだ値のまま書き戻す)。
    return this.savePano(
      (list) => list.filter((m) => !drop.has(m.id)),
      (list) => list.filter((v) => !drop.has(v.id)),
    );
  }

  /** ids のうち今消せるもの(3D の区画は編集中の区画を、パノラマのマスクはセッションで直しているマスクを除く。一覧の順で、区画が先)。 */
  #removable(ids: ReadonlySet<string>): readonly string[] {
    const editingId = this.#editingId();
    const panoEditing = this.#panoSession()?.start.id ?? null;
    return [...this.#volumes().filter((v) => ids.has(v.id) && v.id !== editingId), ...this.#masks2d().filter((m) => ids.has(m.id) && m.id !== panoEditing)].map((x) => x.id);
  }

  /**
   * 「新しく始める」(§73.4.3): 確認が真なら空のプロジェクトで置き換え、follow と同じく読み直す。編集中・書き出しの間はしない。
   * maskReset の失敗(reject を含む)は notice に saveFailed を入れる。
   */
  async reset(): Promise<void> {
    const site = this.#site;
    if (site === null || !site.mask || this.editing() || this.#panoSession() !== null || this.#busy()) return;
    const generation = this.#generation;
    if (!(await this.#deps.confirmReset())) return;
    if (generation !== this.#generation || this.editing() || this.#panoSession() !== null || this.#busy()) return;
    const r = await this.#enqueue(() => this.#deps.bridge.maskReset(site.handle)).catch(() => null);
    if (generation !== this.#generation) return;
    if (r === null || !r.ok) {
      this.#notice.set(saveFailed(r === null ? 'other' : r.error.kind));
      return;
    }
    await this.#reload();
  }

  /** 輪郭の入切(一覧に無い ID は受けない。パノラマのマスクの id も受ける。§73.24.3)。 */
  setOutlined(id: string, on: boolean): void {
    if (this.#knownIds().has(id)) this.#setOutlinedIds([id], on);
  }

  /** 3D の区画とパノラマのマスクの id(輪郭とホバーが受ける id。どちらも uuid で重ならない。§73.24.3)。 */
  #knownIds(): ReadonlySet<string> {
    return new Set([...this.#volumes().map((v) => v.id), ...this.#masks2d().map((m) => m.id)]);
  }

  /** まとめての輪郭の入切。 */
  setOutlinedMany(ids: readonly string[], on: boolean): void {
    const known = this.#knownIds();
    const targets = ids.filter((id) => known.has(id));
    if (targets.length > 0) this.#setOutlinedIds(targets, on);
  }

  #setOutlinedIds(ids: readonly string[], on: boolean): void {
    const cur = this.#outlined();
    if (ids.every((id) => cur.has(id) === on)) return;
    const next = new Set(cur);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    this.#outlined.set(next);
  }

  /** ホバーを替える(一覧に無い ID は null と同じ)。 */
  setHover(id: string | null): void {
    const next = id !== null && this.#knownIds().has(id) ? id : null;
    if (this.#hoverId() !== next) this.#hoverId.set(next);
  }

  /** その区画(編集中の区画ならセッションの形)を見る視点へ移す。読めない形なら何もしない(§73.4.3)。 */
  viewVolume(id: string): void {
    const session = this.#deps.hide.session();
    if (this.#editingId() === id && session?.shape != null) {
      this.#deps.hide.viewShape(session.shape);
      return;
    }
    const shape = this.rows().find((r) => r.id === id)?.shape ?? null;
    if (shape !== null) this.#deps.hide.viewShape(shape);
  }

  /**
   * パノラマのマスクの行のダブルクリック(§73.24.3): 描いたパノラマへ移り、形の中心を向く(視野角は今のまま)。今のパノラマでも向きを替える。
   * 見つからない(imageId が null)・開けない(表示していないパノラマ)なら偽。
   */
  viewPano(id: string): Promise<boolean> {
    const m = this.#masks2d().find((x) => x.id === id);
    if (m === undefined || m.imageId === null) return Promise.resolve(false);
    return this.#openPano(m.imageId, centerOf(m.mask.shape));
  }

  // ---- 書き出し(§73.9) ----

  /** 書き出しの状態を替える。running の間だけ錠を掛け、running に入るときに注意の控えを空にする。 */
  #setExport(state: MaskExportState): void {
    if (state.kind === 'running' && this.#exportState().kind !== 'running') {
      this.#warnings = [];
      this.#exportSeq++;
    }
    this.#exportState.set(state);
    this.locked.set(state.kind === 'running');
  }

  /**
   * 「書き出し…」(§73.9.2): 出力先を選ぶ → 既にあるものがあれば上書きを確かめる(maskOverwriteAsk) → 始める。
   * 毎回 maskExportPick から始める(main が覚えた出力先の existing は done の後に古くなるため)。
   */
  async exportRun(): Promise<void> {
    const site = this.#site;
    if (site === null || this.exportBlock() !== null) return;
    const generation = this.#generation;
    this.#starting.set(true);
    try {
      const picked = await this.#deps.bridge.maskExportPick(site.handle);
      if (generation !== this.#generation) return;
      if (!picked.ok) {
        // aborted はダイアログの間に bundle が替わったとき(follow が idle に戻す)。
        if (picked.error.kind !== 'aborted') this.#setExport({ kind: 'failed', code: picked.error.kind, warnings: [] });
        return;
      }
      const target = picked.value;
      if (target === null) return;
      if ('rejected' in target) {
        this.#setExport({ kind: 'failed', code: target.rejected, warnings: [] });
        return;
      }
      // 保存のダイアログが bundle の上書きを確かめたと main が言うとき(confirmed)だけ聞かない。ほかはアプリが確かめる。
      const ask = maskOverwriteAsk(target);
      if (ask !== null) {
        const paths = ask === 'both' ? [target.output, target.report] : [ask === 'bundle' ? target.output : target.report];
        const ok = await this.#deps.confirmOverwrite(ask, paths);
        if (!ok || generation !== this.#generation) return;
      }
      // 始める前に running にする(maskExportStart の応えより先に届く出来事を受けるため)。入力の種類は running が持つ(詳細設計 §75.2)。
      this.#setExport({ kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: target.kind });
      const started = await this.#deps.bridge.maskExportStart(site.handle, target.existing.length > 0);
      if (generation !== this.#generation || this.#exportState().kind !== 'running') return;
      if (!started.ok) this.#setExport({ kind: 'failed', code: started.error.kind, warnings: [] });
      else if (started.value !== 'started') this.#setExport({ kind: 'failed', code: started.value, warnings: [] });
    } catch {
      if (generation === this.#generation) this.#setExport({ kind: 'failed', code: 'other', warnings: [] });
    } finally {
      this.#starting.set(false);
    }
  }

  /**
   * 取り消し: running で中止を頼んでいなければ、aborting にして maskExportAbort を 1 回呼ぶ。
   * 頼めなかった(reject・Result の失敗)ときは、同じ書き出しの running のままなら aborting を偽に戻す(もう一度押せるように)。
   */
  exportAbort(): void {
    const state = this.#exportState();
    if (state.kind !== 'running' || state.aborting) return;
    this.#exportState.set({ ...state, aborting: true });
    const seq = this.#exportSeq;
    const undo = (): void => {
      const now = this.#exportState();
      if (now.kind === 'running' && now.aborting && this.#exportSeq === seq) this.#exportState.set({ ...now, aborting: false });
    };
    this.#deps.bridge.maskExportAbort().then((r) => {
      if (!r.ok) undo();
    }, undo);
  }

  /** 「フォルダを開く」(done のときだけ)。 */
  exportReveal(): void {
    if (this.#exportState().kind === 'done') void this.#deps.bridge.maskExportReveal().catch(() => undefined);
  }

  /** 「この bundle を開く」(NVD は「この NVD を開く」。done のときだけ): main が入口の一覧に足した行を、openInstance で選んで開く。足せなければ null。 */
  async exportOpen(): Promise<InstanceView | null> {
    if (this.#exportState().kind !== 'done') return null;
    const r = await this.#deps.bridge.maskExportOpen();
    if (!r.ok || r.value === null) return null;
    await this.#deps.openInstance(r.value);
    return r.value;
  }

  /** 結果の行の ×: idle に戻す(running の間はしない)。 */
  exportDismiss(): void {
    if (this.#exportState().kind !== 'running') this.#setExport({ kind: 'idle' });
  }

  /** main からの書き出しの出来事(app.config.ts が onMaskExport からつなぐ)。running でなければ捨てる。 */
  exportEvent(event: MaskExportEvent): void {
    const state = this.#exportState();
    if (state.kind !== 'running') return;
    switch (event.kind) {
      case 'progress':
        this.#exportState.set({ ...state, phase: event.phase, done: event.done, total: event.total });
        break;
      case 'warning':
        this.#warnings.push(event.code);
        break;
      case 'done':
        this.#setExport({ kind: 'done', outputName: event.outputName, elapsedMs: event.elapsedMs, warnings: [...this.#warnings], format: state.format });
        break;
      case 'aborted':
        this.#setExport({ kind: 'aborted' });
        break;
      case 'failed':
        this.#setExport({ kind: 'failed', code: event.code, warnings: [...this.#warnings] });
        break;
    }
  }
}
