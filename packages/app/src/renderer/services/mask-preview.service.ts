// マスクのプレビューと数え上げ(詳細設計 §73.13、統合の手順 4 の設計 §5.7)。main のマスクのヘルパー(§73.12)に頼むきっかけと、届いた結果の状態を持つ。
// 写るパノラマの数え上げ(§73.13.2)と、パノラマのプレビュー(§73.14.4)と、当たる範囲の重ね表示(§73.15.2)と、点群のプレビューの判定(§73.16.2)を持つ。
// 機能の口(capabilities.mask)が偽のサイトでは IPC を 1 つも出さない。ヘルパーが使えない(道具が無い・続けて落ちた)間も頼まない(§73.13.2)。
// Angular の effect を持たない素の部品で、app.config の工場が sync() を effect から呼ぶ(試験は sync() を直に呼ぶ)。
import { computed, signal, untracked, type Signal } from '@angular/core';
import { CloudPreviewJudge, localCloudPaint, needsCloudCollect, normalizeVolume, type PlannedVolume, type Volume, type VolumePaint } from '../../shared/be-core.ts';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { MaskToolsStatus } from '../../shared/mask-api.ts';
import { isMaskPanoPanorama, maskPanoReadable, type MaskPanoPreview, type MaskPanoView } from '../../shared/mask-pano.ts';
import { maskPaintKey, maskShapeKey } from '../../shared/mask-keys.ts';
import type { MaskCloudPaint, MaskCountRow, MaskOverlayValue, MaskServiceEvent, MaskServiceState } from '../../shared/mask-service-api.ts';
import { maskShapeOf, sameMaskShape, type MaskShape } from '../../shared/mask-volume.ts';
import { sameMaskVolumes, type MaskService } from './mask.service.ts';
import type { SettingsService } from './settings.service.ts';

/** 新しい形の区画が出てから数え上げを頼むまでの間引き(ms。統合の計画の決めた値。§73.13.2)。 */
export const MASK_COUNT_DEBOUNCE_MS = 500;

/** 区画・地点・入切が変わってから、パノラマのプレビューを頼むまでの静かな間(ms。統合の計画の決めた値。§73.14.4)。 */
export const MASK_PREVIEW_DEBOUNCE_MS = 400;

/** 重ね表示: セッションで形が動いている間の粗い追従の間隔(ms。応えを待っていないときだけ。統合の計画の決めた値。§73.15.2)。 */
export const MASK_OVERLAY_DRAG_MS = 100;

/**
 * 区画 1 つの写るパノラマの数(§73.13.2)。found は写る地点の imageId(届いた順)。unreadable はヘルパーが読めなかった地点の数。
 * done の姿の total は数えた地点の数(probe が読む)。
 */
export type MaskCount =
  | { readonly kind: 'counting'; readonly done: number; readonly total: number; readonly found: readonly number[]; readonly unreadable: number }
  | { readonly kind: 'done'; readonly total: number; readonly found: readonly number[]; readonly unreadable: number };

/**
 * プレビューと数え上げを使えない理由(§73.13.2)。notReady はプロジェクトを読めていない、stopped はヘルパーが続けて落ちてあきらめた、
 * unavailable は道具の確かめの IPC が失敗したか、道具の確かめは通ったのに main がヘルパーを起こせなかった(理由が分からない)。
 */
export type MaskPreviewBlock = 'notReady' | 'stopped' | 'unavailable' | NonNullable<MaskToolsStatus['reason']>;

type MaskPreviewBridge = Pick<SiteVantageBridge, 'maskCount' | 'maskCountCancel' | 'maskServiceRetry' | 'maskPreview' | 'maskPreviewClear' | 'maskOverlay' | 'maskCloudPreview'>;

/** パノラマのプレビューの試験の口(§73.14.4)。imageId・changed は最後に届いた応え(取り消した・まだ無ければ null)。 */
export interface MaskPanoPreviewProbe {
  readonly on: boolean;
  readonly busy: boolean;
  readonly imageId: number | null;
  readonly changed: number | null;
}

/** 重ね表示の試験の口(§73.15.2)。imageId・coarse・volumes は描いている区分(無ければ null・null・0)。volumes は区分のある区画の数。failed は overlayFailed。 */
export interface MaskOverlayProbe {
  readonly on: boolean;
  readonly imageId: number | null;
  readonly coarse: boolean | null;
  readonly volumes: number;
  readonly failed: boolean;
}

/** 重ね表示に描く区分と、編集中の区画の id(§73.15.2)。 */
export interface MaskOverlayLayer {
  readonly value: MaskOverlayValue;
  readonly editingId: string | null;
}

export interface MaskPreviewDeps {
  readonly bridge: MaskPreviewBridge;
  readonly mask: Pick<MaskService, 'status' | 'volumes' | 'tools' | 'exportState' | 'effectiveVolumes' | 'editing' | 'editingId' | 'effectiveMasks2d' | 'panoSession'> &
    Partial<Pick<MaskService, 'toolsFailed' | 'retryTools'>>;
  /** 開いているサイト(handle は openHandle、mask は capabilities().mask)。 */
  readonly site: { handle(): number | null; mask(): boolean };
  /** 設定(panels.mask の入切を読み書きする)。 */
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  /** パノラマの表示(imageId は表示しているパノラマ。点群の表示なら null。refreshImage は PanoViewService.refreshImage)。 */
  readonly pano: { imageId(): number | null; refreshImage(): Promise<void> };
  /** 時計の差し込み口(run を ms の後に 1 回呼び、返した関数で取り消す)。既定は setTimeout。 */
  readonly schedule?: (run: () => void, ms: number) => () => void;
}

const defaultSchedule = (run: () => void, ms: number): (() => void) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

/** sync() が読む入力(signal から集めた今の値)。 */
interface PreviewInput {
  readonly handle: number | null;
  readonly enabled: boolean;
  /** 区画「マスク」を開いているか、マスクの編集のセッションの間か(§73.13.2。浮かせた編集の枠で右の枠が別の区画でも止めない)。 */
  readonly open: boolean;
  readonly block: MaskPreviewBlock | null;
  readonly toolsOk: boolean;
  readonly exporting: boolean;
  readonly volumes: readonly Volume[];
  /** パノラマのプレビューの入切(設定の値)。 */
  readonly panoOn: boolean;
  /** 表示しているパノラマ(点群の表示は null)。 */
  readonly imageId: number | null;
  /** セッションの形と属性を当てた区画の列(MaskService.effectiveVolumes)。 */
  readonly effective: readonly Volume[];
  /** 重ね表示の入切(設定の値)。 */
  readonly overlayOn: boolean;
  /** マスクの編集のセッションの間か(MaskService.editingId が null でない)。 */
  readonly editing: boolean;
  /** 点群のプレビューの入切(設定の値)。 */
  readonly cloudOn: boolean;
  /** パノラマの 2D のマスク(保存した値 + セッションの途中の形。MaskService.effectiveMasks2d。今のパノラマの分を panoMasks で取り出す。§73.18.4・§73.21.4)。 */
  readonly masks2d: readonly MaskPanoView[];
}

/** パノラマのプレビューで出したい中身(§73.14.4)。volumes は形の読める区画だけ。 */
interface PanoKey {
  readonly handle: number;
  readonly imageId: number;
  readonly volumes: readonly Volume[];
  /** 今のパノラマに付いた 2D のマスク(保存した値。§73.18.4)。 */
  readonly masks2d: readonly MaskPanoPreview[];
}

/** 今のパノラマ(imageId)に付いた保存済みの 2D のマスク(形(maskPanoReadable。書き出しが当てる形)と処理の確かめ(main と同じ)を通るものだけ。通らない形は main が断るので送らない)。 */
function panoMasks(masks2d: readonly MaskPanoView[], imageId: number): readonly MaskPanoPreview[] {
  return masks2d.filter((m) => m.imageId === imageId && maskPanoReadable(m.mask.shape) && isMaskPanoPanorama(m.mask.panorama)).map((m) => ({ id: m.id, shape: m.mask.shape, panorama: m.mask.panorama }));
}

const sameMasks2d = (a: readonly MaskPanoPreview[], b: readonly MaskPanoPreview[]): boolean => a.length === b.length && (a.length === 0 || JSON.stringify(a) === JSON.stringify(b));

const samePanoKey = (a: PanoKey | null, b: PanoKey): boolean => a !== null && a.handle === b.handle && a.imageId === b.imageId && sameMaskVolumes(a.volumes, b.volumes) && sameMasks2d(a.masks2d, b.masks2d);

/**
 * ヘルパーに頼んでよいか(数え上げとプレビューの共通の条件。§73.13.2・§73.14.4): サイトが開いていて機能の口が真・区画「マスク」を開いているか
 * マスクの編集のセッションの間・使えない理由が無い・道具の確かめが通った。書き出しの間は、数え上げは止め、プレビューは今の表示を保つので、ここでは見ない。
 * 重ね表示・点群のプレビューも同じ条件に入切を足して使う。
 */
const previewUsable = (i: PreviewInput): boolean => i.handle !== null && i.enabled && i.open && i.block === null && i.toolsOk;

/** 数え上げを進めるか(§73.13.2)。 */
const countActive = (i: PreviewInput): boolean => previewUsable(i) && !i.exporting;

/** パノラマのプレビューを出すか(§73.14.4。書き出しの間は出したまま止めるので、ここでは見ない)。 */
const panoActive = (i: PreviewInput): boolean => previewUsable(i) && i.panoOn && i.imageId !== null;

/** 重ね表示を出すか(§73.15.2。書き出しの間は出したまま止めるので、ここでは見ない)。 */
const overlayActive = (i: PreviewInput): boolean => previewUsable(i) && i.overlayOn && i.imageId !== null;

/** 点群のプレビューの判定を当てるか(§73.16.2。パノラマの表示かどうかは見ない。書き出しの間は今の判定を保つので、ここでは見ない)。 */
const cloudActive = (i: PreviewInput): boolean => previewUsable(i) && i.cloudOn;

/** 点群のプレビューの判定に使う区画 1 つ(§73.16.2)。key は塗りの鍵、collect は塗り方をヘルパーに集めてもらうか。 */
interface CloudEntry {
  readonly volume: Volume;
  readonly planned: PlannedVolume;
  readonly key: string;
  readonly collect: boolean;
}

/** 形の読める区画のうち正規化できるもの(自己交差は書き出しでも誤りなので判定に入れない。bundle-editor の previewEntries)。 */
function cloudEntries(volumes: readonly Volume[]): CloudEntry[] {
  const out: CloudEntry[] = [];
  for (const volume of readableVolumes(volumes)) {
    let planned: PlannedVolume;
    try {
      planned = normalizeVolume(volume);
    } catch {
      continue;
    }
    out.push({ volume, planned, key: maskPaintKey(volume), collect: needsCloudCollect(planned.pointCloud) });
  }
  return out;
}

/** 判定を作り直す鍵: bundle と、区画の塗りの鍵の並び(重なりの順位は並びにも依る)。名前・パノラマへの処理では替わらない。 */
const cloudSignature = (handle: number, entries: readonly CloudEntry[]): string => JSON.stringify([handle, entries.map((e) => e.key)]);

/** IPC の塗り方 → core の塗り方。 */
const volumePaintOf = (p: MaskCloudPaint): VolumePaint => (p.kind === 'color' ? { kind: 'color', rgb: p.rgb } : { kind: 'voxel', grid: p.grid, table: { capacity: p.capacity, keys: p.keys, colors: p.colors } });

/** 重ね表示で出したい中身(§73.15.2)。signature は区画の id・形の鍵・方式が「なし」か(名前・強さ・色では替わらない)。 */
interface OverlayKey {
  readonly handle: number;
  readonly imageId: number;
  readonly signature: string;
}

/**
 * 重ね表示を求め直す鍵(bundle-editor の overlay.service.ts の signatureOf を写したもの)。形の鍵の隠れの設定は既定で作る
 * (レンダラは書き出しの設定を持たない。main は本当の設定で求める)。
 */
const overlaySignature = (volumes: readonly Volume[]): string => JSON.stringify(volumes.map((v) => [v.id, maskShapeKey(v, undefined), v.panorama.method === 'none']));

const sameOverlayKey = (a: OverlayKey | null, b: OverlayKey): boolean => a !== null && a.handle === b.handle && a.imageId === b.imageId && a.signature === b.signature;

/** 形の読める区画だけ(形の読めない区画はヘルパーも断り、頼みの全体が断られる。§73.13.2)。 */
const readableVolumes = (volumes: readonly Volume[]): readonly Volume[] => volumes.filter((v) => maskShapeOf(v) !== null);

export class MaskPreviewService {
  readonly #deps: MaskPreviewDeps;
  readonly #schedule: (run: () => void, ms: number) => () => void;
  readonly #serviceState = signal<MaskServiceState>('idle');
  /** ヘルパーの状態(main の知らせのまま。bundle を替えると idle に戻す)。 */
  readonly serviceState: Signal<MaskServiceState> = this.#serviceState.asReadonly();
  readonly #sectionOpen = signal(false);
  /** プレビューと数え上げを使えない理由(使えるなら null)。 */
  readonly block: Signal<MaskPreviewBlock | null>;
  readonly #counts = signal<ReadonlyMap<string, MaskCount>>(new Map());
  /** 区画の id → 数(保存してある、形の読める区画だけ)。 */
  readonly counts: Signal<ReadonlyMap<string, MaskCount>> = this.#counts.asReadonly();
  readonly #countFailed = signal(false);
  /** 直前の数え上げが失敗した(取り消し・差し替えを除く)。次の頼みで偽に戻す。 */
  readonly countFailed: Signal<boolean> = this.#countFailed.asReadonly();
  readonly #countRunning = signal(false);
  /** 数え上げが動いている(頼みの応えか間引きを待っている)。偽の間は、数の無い行に「数え中…」を出さない(§73.13.3)。 */
  readonly countRunning: Signal<boolean> = this.#countRunning.asReadonly();
  readonly #input: Signal<PreviewInput>;
  /** パノラマのプレビューの入切(設定 panels.mask.panoPreview の値。§73.14.4)。 */
  readonly panoPreview: Signal<boolean>;
  readonly #panoBusy = signal(false);
  /** パノラマのプレビューの応えを待っている。 */
  readonly panoPreviewBusy: Signal<boolean> = this.#panoBusy.asReadonly();
  readonly #panoFailed = signal(false);
  /** 直前のパノラマのプレビューが失敗した(取り消し・差し替えを除く)。次の頼みで偽に戻す。 */
  readonly panoPreviewFailed: Signal<boolean> = this.#panoFailed.asReadonly();
  readonly #panoShown = signal<{ readonly imageId: number; readonly changed: number } | null>(null);
  /** 重ね表示の入切(設定 panels.mask.overlay の値。§73.15.2)。 */
  readonly overlay: Signal<boolean>;
  readonly #overlayShown = signal<{ readonly value: MaskOverlayValue; readonly coarse: boolean } | null>(null);
  readonly #overlayFailed = signal(false);
  /** 直前の重ね表示の頼みが失敗した(取り消し・差し替え・aborted を除く)。次の頼み・入切を切・区画を閉じる・bundle を替えると偽に戻す(§73.15.2)。 */
  readonly overlayFailed: Signal<boolean> = this.#overlayFailed.asReadonly();
  /** 重ね表示に描く区分(invalid の区画は除いてある)と編集中の区画の id。描かないときは null(§73.15.2)。 */
  readonly overlayLayer: Signal<MaskOverlayLayer | null>;
  /** パノラマのマスクの塗りを出すか(重ね表示と同じ条件: 入切が入で、使えるとき・パノラマの表示の間。§73.23.6)。 */
  readonly panoMaskFill: Signal<boolean>;
  /** 点群のプレビューの入切(設定 panels.mask.cloudPreview の値。§73.16.2)。 */
  readonly cloudPreview: Signal<boolean>;
  readonly #cloudBusy = signal(false);
  /** 点群のプレビューの塗り方の応えを待っている。 */
  readonly cloudPreviewBusy: Signal<boolean> = this.#cloudBusy.asReadonly();
  readonly #cloudFailed = signal(false);
  /** 直前の点群のプレビューの塗り方の頼みが失敗した(aborted を除く)。次の頼み・判定を作り直す・入切を切・区画を閉じる・bundle を替えると偽に戻す(§73.16.2)。 */
  readonly cloudPreviewFailed: Signal<boolean> = this.#cloudFailed.asReadonly();
  readonly #cloudJudge = signal<CloudPreviewJudge | null>(null);
  /** 点群に当てる判定(当てないときは null。viewport の effect が CloudView.setMaskJudge へ渡す)。 */
  readonly cloudJudge: Signal<CloudPreviewJudge | null> = this.#cloudJudge.asReadonly();

  // ---- 数え上げ(§73.13.2) ----
  /** 今の bundle(handle と mask の組)。替わったら数と状態を捨てる。 */
  #site: { readonly handle: number | null; readonly enabled: boolean } | null = null;
  /** 最後に見た、形の読める保存済みの区画(id → 形)。新しい形が出たかを比べる。 */
  #seen = new Map<string, MaskShape>();
  /** 最後に見た、頼む区画の列(形の読めるものだけ。保存の順)。 */
  #targets: readonly Volume[] = [];
  /** 数え直しが要る(新しい形が出た・取り消した頼みの続きがある)。進められるときに頼む。 */
  #needed = false;
  /** main が先に取りやめた頼みの続き(aborted)。進められない間を経たら #needed にする(同じ入力のまま頼み直しを繰り返さない)。 */
  #resume = false;
  /** 間引きの待ちの取り消し(待っていなければ null)。 */
  #cancelTimer: (() => void) | null = null;
  /** 応えを待っている頼みの番号(無ければ null)。 */
  #inflight: number | null = null;
  /** 頼みの番号(アプリの間ずっと増やす。前の bundle の知らせを今の頼みと取り違えない)。 */
  #request = 0;

  // ---- パノラマのプレビュー(§73.14.4) ----
  /** 出したい中身(待っている・頼んだもの。出さない間は null)。 */
  #panoKey: PanoKey | null = null;
  /** 頼み直しが要る(中身が替わった・取りやめの続き)。 */
  #panoNeeded = false;
  /** main が先に取りやめた頼みの続き(数え上げの #resume と同じ)。 */
  #panoResume = false;
  #panoCancelTimer: (() => void) | null = null;
  /** 応えを待っている頼みの番号(無ければ null)。 */
  #panoInflight: number | null = null;
  #panoSeq = 0;
  /** main がプレビューを覚えているかもしれない(頼んでから取り消していない)。 */
  #panoHeld = false;

  // ---- 重ね表示(§73.15.2) ----
  /** 出したい中身(出さない間は null)。 */
  #overlayKey: OverlayKey | null = null;
  /** 落ち着いたときの頼み(coarse: false)が要る。 */
  #overlayNeeded = false;
  /** main が先に取りやめた頼みの続き(パノラマのプレビューの #panoResume と同じ)。 */
  #overlayResume = false;
  #overlayCancelTimer: (() => void) | null = null;
  /** 粗い追従の間隔の待ち(待っている間は粗く頼まない)。 */
  #overlayCancelGate: (() => void) | null = null;
  /** 応えを待っている頼みの番号(無ければ null)。 */
  #overlayInflight: number | null = null;
  #overlaySeq = 0;
  /** main の aborted の後に 1 回だけ頼み直した(中身が替わる・応えが届くと偽に戻す)。パノラマのプレビューと重ね表示。 */
  #panoRetried = false;
  #overlayRetried = false;

  // ---- 点群のプレビュー(§73.16.2) ----
  /** 当てたい判定の鍵(待っている・頼んだ・当てたもの。当てない間は null)。 */
  #cloudSig: string | null = null;
  #cloudNeeded = false;
  #cloudResume = false;
  #cloudRetried = false;
  #cloudCancelTimer: (() => void) | null = null;
  #cloudInflight: number | null = null;
  #cloudSeq = 0;
  /** 集めた塗り方(塗りの鍵 → 塗り方)と、ヘルパーが正規化できなかった鍵。判定を作るたびに今の区画に無い鍵を捨てる。 */
  readonly #cloudPaints = new Map<string, VolumePaint>();
  readonly #cloudInvalid = new Set<string>();

  constructor(deps: MaskPreviewDeps) {
    this.#deps = deps;
    this.#schedule = deps.schedule ?? defaultSchedule;
    this.block = computed<MaskPreviewBlock | null>(() => {
      const s = deps.mask.status();
      if (!deps.site.mask() || (s !== 'ready' && s !== 'none')) return 'notReady';
      const tools = deps.mask.tools();
      if (tools !== null && !tools.ok) return tools.reason ?? 'nodeNotFound';
      // 道具の確かめの IPC が失敗した: 理由が分からないので unavailable(「もう一度試す」で確かめ直す)。
      if (tools === null && deps.mask.toolsFailed?.() === true) return 'unavailable';
      const state = this.#serviceState();
      if (state === 'stopped') return 'stopped';
      // 道具の確かめ(MaskService.tools)は通ったのに、main がヘルパーを起こせなかった。理由が分からないので、Node が無いとは言わずに出す。
      if (state === 'unavailable') return 'unavailable';
      return null;
    });
    this.panoPreview = computed(() => deps.settings.settings().panels.mask.panoPreview);
    this.overlay = computed(() => deps.settings.settings().panels.mask.overlay);
    this.cloudPreview = computed(() => deps.settings.settings().panels.mask.cloudPreview);
    this.#input = computed<PreviewInput>(() => ({
      handle: deps.site.handle(),
      enabled: deps.site.mask(),
      // 区画を開いているか、編集のセッション(3D の区画の客か、パノラマのマスクのセッション。§73.21.4)の間。
      open: this.#sectionOpen() || deps.mask.editing() || deps.mask.panoSession() !== null,
      block: this.block(),
      toolsOk: deps.mask.tools()?.ok === true,
      exporting: deps.mask.exportState().kind === 'running',
      volumes: deps.mask.volumes(),
      panoOn: this.panoPreview(),
      imageId: deps.pano.imageId(),
      effective: deps.mask.effectiveVolumes(),
      overlayOn: this.overlay(),
      editing: deps.mask.editingId() !== null,
      cloudOn: this.cloudPreview(),
      masks2d: deps.mask.effectiveMasks2d(),
    }));
    this.panoMaskFill = computed(() => overlayActive(this.#input()));
    this.overlayLayer = computed(() => {
      const shown = this.#overlayShown();
      return shown === null ? null : { value: shown.value, editingId: deps.mask.editingId() };
    });
  }

  /** 重ね表示の入切を設定に書く(§73.15.2)。 */
  setOverlay(on: boolean): void {
    void this.#deps.settings.patch({ panels: { mask: { overlay: on } } });
  }

  /** 重ね表示の試験の口(§73.15.2)。 */
  probeOverlay(): MaskOverlayProbe {
    const shown = this.#overlayShown();
    return { on: this.overlay(), imageId: shown?.value.imageId ?? null, coarse: shown?.coarse ?? null, volumes: shown?.value.volumes.filter((v) => v.rects.length > 0).length ?? 0, failed: this.#overlayFailed() };
  }

  /** 点群のプレビューの入切を設定に書く(§73.16.2)。 */
  setCloudPreview(on: boolean): void {
    void this.#deps.settings.patch({ panels: { mask: { cloudPreview: on } } });
  }

  /** 点群のプレビューの試験の口(§73.16.2。当てたかは CloudView が持つので viewport が足す)。 */
  probeCloud(): { readonly on: boolean; readonly busy: boolean; readonly failed: boolean } {
    return { on: this.cloudPreview(), busy: this.#cloudBusy(), failed: this.#cloudFailed() };
  }

  /** パノラマのプレビューの入切を設定に書く(§73.14.4)。書けた設定から sync が読む。 */
  setPanoPreview(on: boolean): void {
    void this.#deps.settings.patch({ panels: { mask: { panoPreview: on } } });
  }

  /** パノラマのプレビューの試験の口(§73.14.4)。 */
  probePano(): MaskPanoPreviewProbe {
    const shown = this.#panoShown();
    return { on: this.panoPreview(), busy: this.#panoBusy(), imageId: shown?.imageId ?? null, changed: shown?.changed ?? null };
  }

  /** 区画「マスク」を開いている間だけ真にする(app.config の effect が入れる)。マスクの編集のセッションの間は、閉じていても頼む(§73.13.2)。 */
  setSectionOpen(open: boolean): void {
    this.#sectionOpen.set(open);
    untracked(() => this.sync());
  }

  /** 入力(サイト・区画の開閉・状態・道具・書き出し・区画の列)に合わせて頼む・取り消す。app.config の effect が呼ぶ。何度呼んでもよい。 */
  sync(): void {
    const input = this.#input();
    untracked(() => this.#apply(input));
  }

  /**
   * 「もう一度試す」(§73.13.3): 使えない理由が stopped か unavailable のときだけ。道具の確かめの IPC が失敗していれば確かめ直し、
   * ヘルパーが stopped・unavailable なら main に起こし直しを頼み、数え直す。
   */
  retry(): void {
    const handle = this.#deps.site.handle();
    const block = this.block();
    if ((block !== 'stopped' && block !== 'unavailable') || handle === null || !this.#deps.site.mask()) return;
    this.#needed = true;
    this.#countFailed.set(false);
    if (this.#deps.mask.tools() === null && this.#deps.mask.toolsFailed?.() === true) {
      this.#deps.mask.retryTools?.();
      return;
    }
    // 応えは待たない。起こし直せると main が idle を知らせ、block が外れて数え上げが進む。
    this.#deps.bridge.maskServiceRetry(handle).catch(() => undefined);
  }

  /** main の知らせ(bridge.onMaskService)。 */
  serviceEvent(event: MaskServiceEvent): void {
    if (event.kind === 'state') {
      this.#serviceState.set(event.state);
      untracked(() => this.sync());
      return;
    }
    // 今の頼みの知らせだけを採る(前の頼み・前の bundle の知らせは捨てる)。
    if (event.request !== this.#inflight) return;
    const next = new Map(this.#counts());
    for (const row of event.rows) {
      if (!this.#seen.has(row.id)) continue;
      next.set(row.id, event.full ? countOf(row.done, row.total, row.found, row.unreadable) : added(next.get(row.id), row));
    }
    this.#counts.set(next);
  }

  #apply(given: PreviewInput): void {
    let input = given;
    const site = this.#site;
    if (site === null || site.handle !== input.handle || site.enabled !== input.enabled) {
      this.#reset(input);
      // 状態を idle に戻したので、block を読み直す(前の bundle の stopped で止めたままにしない)。
      input = this.#input();
    }
    this.#observe(input.volumes);
    this.#applyCount(input);
    this.#applyPano(input);
    this.#applyOverlay(input);
    this.#applyCloud(input);
    this.#syncRunning();
  }

  /** countRunning を今の待ち(応えか間引き)に合わせる。 */
  #syncRunning(): void {
    this.#countRunning.set(this.#inflight !== null || this.#cancelTimer !== null);
  }

  #applyCount(input: PreviewInput): void {
    if (!countActive(input)) {
      this.#stopTimer();
      if (this.#resume) {
        this.#resume = false;
        this.#needed = true;
      }
      // 失敗した数え上げは、区画を開き直す・書き出しが終わる(次に進められる)ときに試し直す(一時の失敗のまま「数えられません」を残さない)。
      if (this.#countFailed()) this.#needed = true;
      if (this.#inflight !== null) {
        // 区画を閉じた・書き出しが始まった・使えなくなった: 取り消して、次に進められるときに続きから数える(台帳は main が持つ)。
        this.#inflight = null;
        this.#needed = true;
        this.#deps.bridge.maskCountCancel().catch(() => undefined);
      }
      return;
    }
    if (this.#needed && this.#cancelTimer === null) this.#startTimer();
  }

  /** bundle が替わった(Review Focus 1): 数・状態・待ちを捨てる。前の頼みは main が bundle を閉じるときに取り消すので、ここでは送らない。 */
  #reset(input: PreviewInput): void {
    this.#site = { handle: input.handle, enabled: input.enabled };
    this.#stopTimer();
    this.#inflight = null;
    this.#seen = new Map();
    this.#targets = [];
    this.#needed = false;
    this.#resume = false;
    this.#counts.set(new Map());
    this.#countFailed.set(false);
    this.#serviceState.set('idle');
    // パノラマのプレビュー: main が bundle を閉じるときに覚えを捨てるので、取り消しは送らない。
    this.#stopPanoTimer();
    this.#panoKey = null;
    this.#panoNeeded = false;
    this.#panoResume = false;
    this.#panoInflight = null;
    this.#panoHeld = false;
    this.#panoBusy.set(false);
    this.#panoFailed.set(false);
    this.#panoShown.set(null);
    // 重ね表示: 前の bundle の頼みは main が bundle を閉じるときに取り消す。
    this.#stopOverlay();
    this.#panoRetried = false;
    // 点群のプレビュー: 判定を外し、覚えを捨てる(覚えは bundle ごと)。
    this.#stopCloud(true);
  }

  /** 保存してある区画を見る: 消えた区画の数を捨て、新しい形(新しい id か、形の欄が違う)が出たら数え直しの印を付けて間引きを始め直す。 */
  #observe(volumes: readonly Volume[]): void {
    const seen = new Map<string, MaskShape>();
    const targets: Volume[] = [];
    let changed = false;
    for (const v of volumes) {
      // 形の読めない区画はヘルパーも読めないので頼まない(頼みの全体が断られるため)。
      const shape = maskShapeOf(v);
      if (shape === null) continue;
      seen.set(v.id, shape);
      targets.push(v);
      const before = this.#seen.get(v.id);
      if (before === undefined || !sameMaskShape(before, shape)) changed = true;
    }
    // 消えた区画と、形の替わった区画の数を捨てる(形の替わった行は、数え直しが届くまで前の形の数を出さない)。
    const counts = this.#counts();
    const keep = (id: string): boolean => {
      const now = seen.get(id);
      const before = this.#seen.get(id);
      return now !== undefined && (before === undefined || sameMaskShape(before, now));
    };
    if ([...counts.keys()].some((id) => !keep(id))) this.#counts.set(new Map([...counts].filter(([id]) => keep(id))));
    this.#seen = seen;
    this.#targets = targets;
    if (changed) {
      this.#needed = true;
      this.#stopTimer();
    }
  }

  #startTimer(): void {
    this.#cancelTimer = this.#schedule(() => {
      this.#cancelTimer = null;
      // 時計が effect より先に鳴ったとき(入力が替わった直後)は、入力を読み直して、進める条件が崩れていれば頼まずに印を残す。
      const input = untracked(() => this.#input());
      if (!countActive(input) || input.handle !== this.#site?.handle || input.enabled !== this.#site.enabled) {
        this.#syncRunning();
        return;
      }
      this.#send();
      this.#syncRunning();
    }, MASK_COUNT_DEBOUNCE_MS);
  }

  #stopTimer(): void {
    this.#cancelTimer?.();
    this.#cancelTimer = null;
  }

  /** 数え上げを頼む(前の頼みは main が取り消す)。区画が無ければ頼まない。 */
  #send(): void {
    const handle = this.#site?.handle ?? null;
    this.#needed = false;
    this.#resume = false;
    if (handle === null || this.#targets.length === 0) return;
    const request = ++this.#request;
    this.#inflight = request;
    this.#countFailed.set(false);
    const settle = (failed: boolean, aborted: boolean): void => {
      if (this.#inflight !== request) return;
      this.#inflight = null;
      // main が取りやめた(書き出しが始まった・bundle が替わった): 区画を閉じる・書き出しの間を経たら続きから数える(ここで頼み直して繰り返さない)。
      if (aborted) this.#resume = true;
      else if (failed) this.#countFailed.set(true);
      this.#syncRunning();
    };
    this.#deps.bridge.maskCount(handle, request, this.#targets).then(
      (r) => settle(!r.ok, !r.ok && r.error.kind === 'aborted'),
      () => settle(true, false),
    );
  }

  // ---- パノラマのプレビュー(§73.14.4) ----

  /**
   * 出す条件が崩れたら取り消し(書き出しの間は止めるだけで、今の表示を保つ)、出したい中身(bundle・地点・区画)が替われば 400 ms の待ちを始め直す。
   * 続けて替わる間(ドラッグ)は待ちを始め直すだけなので頼まない。
   */
  #applyPano(input: PreviewInput): void {
    if (!panoActive(input)) {
      this.#stopPanoTimer();
      this.#panoKey = null;
      this.#panoNeeded = false;
      this.#panoResume = false;
      if (this.#panoHeld || this.#panoInflight !== null) this.#clearPano(input);
      return;
    }
    const key: PanoKey = { handle: input.handle!, imageId: input.imageId!, volumes: readableVolumes(input.effective), masks2d: panoMasks(input.masks2d, input.imageId!) };
    if (!samePanoKey(this.#panoKey, key)) {
      // 地点が替わったら、前の地点の覚えをすぐ捨てさせる(待ちの後まで残すと、先読みの棚に前の地点のプレビューつきの粗い段が入る)。
      // 同じ地点で区画だけ替わったときは、新しい応えが届くまで前の覚えを残す。
      if (this.#panoKey !== null && this.#panoKey.imageId !== key.imageId && (this.#panoHeld || this.#panoInflight !== null)) this.#dropPano(key.handle);
      this.#panoKey = key;
      this.#panoNeeded = true;
      this.#panoRetried = false;
      this.#stopPanoTimer();
    }
    if (input.exporting) {
      // 書き出しの間は新しく頼まない(統合の計画の Review Focus 2)。取りやめの続きは、書き出しの後に頼む。
      this.#stopPanoTimer();
      if (this.#panoResume) {
        this.#panoResume = false;
        this.#panoNeeded = true;
      }
      return;
    }
    if (this.#panoNeeded && this.#panoCancelTimer === null) this.#startPanoTimer();
  }

  /**
   * 取り消す(入切を切・パノラマを出る・使えなくなる。Review Focus 4)。待ちの印を消し、main の覚えを捨てさせる。
   * そのパノラマを見たままなら、取り消しの応えの後に refreshImage で元の画像へ戻す。
   */
  #clearPano(input: PreviewInput): void {
    const handle = this.#site?.handle ?? null;
    const shown = this.#panoShown();
    const refresh = input.imageId !== null && (shown === null || shown.imageId === input.imageId);
    this.#forgetPano();
    if (handle === null || !input.enabled) return;
    this.#deps.bridge.maskPreviewClear(handle).then(
      () => {
        if (refresh && this.#site?.handle === handle) void this.#deps.pano.refreshImage();
      },
      () => undefined,
    );
  }

  /** 待ちの印と覚えを消す(取り消しの IPC は呼ぶ側が送る)。 */
  #forgetPano(): void {
    this.#panoInflight = null;
    this.#panoHeld = false;
    this.#panoBusy.set(false);
    this.#panoFailed.set(false);
    this.#panoShown.set(null);
  }

  /** 地点が替わった: 前の地点の頼みと覚えをすぐ捨てさせる(画像は読み直さない。新しい地点の画像は覚えの無いまま読まれる)。 */
  #dropPano(handle: number): void {
    this.#forgetPano();
    this.#deps.bridge.maskPreviewClear(handle).catch(() => undefined);
  }

  #startPanoTimer(): void {
    this.#panoCancelTimer = this.#schedule(() => {
      this.#panoCancelTimer = null;
      // 時計が effect より先に鳴ったときは、入力を読み直して、出す条件が崩れた・中身が替わったなら頼まずに印を残す(次の sync が始め直す)。
      const input = untracked(() => this.#input());
      const key = this.#panoKey;
      if (key === null || !panoActive(input) || input.exporting || input.handle !== this.#site?.handle || !samePanoKey(key, { handle: input.handle!, imageId: input.imageId!, volumes: readableVolumes(input.effective), masks2d: panoMasks(input.masks2d, input.imageId!) })) return;
      this.#sendPano(key);
    }, MASK_PREVIEW_DEBOUNCE_MS);
  }

  #stopPanoTimer(): void {
    this.#panoCancelTimer?.();
    this.#panoCancelTimer = null;
  }

  /** プレビューを頼む(前の頼みは main が取り消す)。応えの後、その地点を見たままなら refreshImage で載せ直す。 */
  #sendPano(key: PanoKey): void {
    this.#panoNeeded = false;
    this.#panoResume = false;
    const seq = ++this.#panoSeq;
    this.#panoInflight = seq;
    this.#panoHeld = true;
    this.#panoBusy.set(true);
    this.#panoFailed.set(false);
    const settle = (): boolean => {
      if (this.#panoInflight !== seq) return false;
      this.#panoInflight = null;
      this.#panoBusy.set(false);
      return true;
    };
    this.#deps.bridge.maskPreview(key.handle, key.imageId, key.volumes, key.masks2d).then(
      (r) => {
        if (!settle()) return;
        if (!r.ok) {
          // main が取りやめた: 失敗にせず、書き出しの後に頼む。書き出しの間でなければ 1 回だけ頼み直す(また取りやめなら次の替わりまで待つ。繰り返さない)。
          if (r.error.kind === 'aborted') {
            this.#panoResume = true;
            if (!this.#panoRetried && !untracked(() => this.#input()).exporting) {
              this.#panoRetried = true;
              this.#panoNeeded = true;
              if (this.#panoCancelTimer === null) this.#startPanoTimer();
            }
          } else this.#failPano(key);
          return;
        }
        this.#panoRetried = false;
        // 変わるタイルが無く、その地点に前に出したプレビューも無い(または変わるタイルが無かった)なら、画像は今のままなので読み直さない(§73.14.4)。
        const before = this.#panoShown();
        const unchanged = r.value.changed === 0 && (before === null || before.imageId !== key.imageId || before.changed === 0);
        this.#panoShown.set({ imageId: key.imageId, changed: r.value.changed });
        if (!unchanged && untracked(() => this.#deps.pano.imageId()) === key.imageId) void this.#deps.pano.refreshImage();
      },
      () => {
        if (settle()) this.#failPano(key);
      },
    );
  }

  /** パノラマのプレビューの失敗(§73.14.4): 印を出し、main が捨てたその地点の覚えに合わせて、見たままなら元の画像へ読み直す。 */
  #failPano(key: PanoKey): void {
    this.#panoFailed.set(true);
    this.#panoShown.set(null);
    if (untracked(() => this.#deps.pano.imageId()) === key.imageId) void this.#deps.pano.refreshImage();
  }

  // ---- 重ね表示(§73.15.2) ----

  /**
   * 出す条件が崩れたら面を消し(応えを待つ頼みは採らない)、出したい中身(bundle・地点・区画の形と方式「なし」か)が替われば 400 ms の待ちを始め直す。
   * 地点が替わったら前の地点の面をすぐ消す。マスクの編集のセッションで形が動いている間は、応えを待っていなければ 100 ms に 1 回まで粗く頼む。
   * 書き出しの間は新しく頼まず、今の面を保つ。
   */
  #applyOverlay(input: PreviewInput): void {
    if (!overlayActive(input)) {
      this.#stopOverlay();
      return;
    }
    const volumes = readableVolumes(input.effective);
    const key: OverlayKey = { handle: input.handle!, imageId: input.imageId!, signature: overlaySignature(volumes) };
    const prev = this.#overlayKey;
    if (!sameOverlayKey(prev, key)) {
      const moved = prev === null || prev.handle !== key.handle || prev.imageId !== key.imageId;
      if (moved) {
        this.#overlayInflight = null;
        this.#overlayShown.set(null);
      }
      this.#overlayKey = key;
      this.#overlayNeeded = true;
      this.#overlayRetried = false;
      this.#stopOverlayTimer();
      if (!moved && input.editing && !input.exporting && this.#overlayInflight === null && this.#overlayCancelGate === null) {
        this.#sendOverlay(key, volumes, true);
        this.#overlayCancelGate = this.#schedule(() => {
          this.#overlayCancelGate = null;
        }, MASK_OVERLAY_DRAG_MS);
      }
    }
    if (input.exporting) {
      this.#stopOverlayTimer();
      if (this.#overlayResume) {
        this.#overlayResume = false;
        this.#overlayNeeded = true;
      }
      return;
    }
    if (this.#overlayNeeded && this.#overlayCancelTimer === null) this.#startOverlayTimer();
  }

  /** 重ね表示をやめる(入切を切・区画を閉じる・パノラマを出る・使えなくなる・bundle を替える): 待ちを止め、待つ応えを採らず、面と失敗の印を消す。 */
  #stopOverlay(): void {
    this.#stopOverlayTimer();
    this.#overlayCancelGate?.();
    this.#overlayCancelGate = null;
    this.#overlayKey = null;
    this.#overlayNeeded = false;
    this.#overlayResume = false;
    this.#overlayRetried = false;
    this.#overlayInflight = null;
    if (this.#overlayShown() !== null) this.#overlayShown.set(null);
    this.#overlayFailed.set(false);
  }

  #startOverlayTimer(): void {
    this.#overlayCancelTimer = this.#schedule(() => {
      this.#overlayCancelTimer = null;
      // 時計が effect より先に鳴ったときは、入力を読み直して、出す条件が崩れた・中身が替わったなら頼まずに印を残す。
      const input = untracked(() => this.#input());
      const key = this.#overlayKey;
      if (key === null || !overlayActive(input) || input.exporting || input.handle !== this.#site?.handle) return;
      const volumes = readableVolumes(input.effective);
      if (!sameOverlayKey(key, { handle: input.handle!, imageId: input.imageId!, signature: overlaySignature(volumes) })) return;
      this.#overlayNeeded = false;
      this.#overlayResume = false;
      this.#sendOverlay(key, volumes, false);
    }, MASK_PREVIEW_DEBOUNCE_MS);
  }

  #stopOverlayTimer(): void {
    this.#overlayCancelTimer?.();
    this.#overlayCancelTimer = null;
  }

  /** 重ね表示を頼む(前の頼みは main が取り消す)。応えの地点が今の地点と違えば捨てる。invalid の区画は描かない。 */
  #sendOverlay(key: OverlayKey, volumes: readonly Volume[], coarse: boolean): void {
    const seq = ++this.#overlaySeq;
    this.#overlayInflight = seq;
    this.#overlayFailed.set(false);
    this.#deps.bridge.maskOverlay(key.handle, key.imageId, volumes, coarse).then(
      (r) => {
        if (this.#overlayInflight !== seq) return;
        this.#overlayInflight = null;
        if (!r.ok) {
          // main が取りやめた: 書き出しの後に頼み直す。書き出しの間でなければ 1 回だけ頼み直す(パノラマのプレビューと同じ)。ほかの失敗は面を消す(同じ入力のまま頼み直さない)。
          if (r.error.kind === 'aborted') {
            this.#overlayResume = true;
            if (!this.#overlayRetried && !untracked(() => this.#input()).exporting) {
              this.#overlayRetried = true;
              this.#overlayNeeded = true;
              if (this.#overlayCancelTimer === null) this.#startOverlayTimer();
            }
          } else {
            this.#overlayShown.set(null);
            this.#overlayFailed.set(true);
          }
          return;
        }
        this.#overlayRetried = false;
        if (r.value.imageId !== this.#overlayKey?.imageId || r.value.imageId !== untracked(() => this.#deps.pano.imageId())) return;
        const invalid = new Set(r.value.invalid);
        this.#overlayShown.set({ value: { ...r.value, volumes: r.value.volumes.filter((v) => !invalid.has(v.id)) }, coarse });
      },
      () => {
        if (this.#overlayInflight !== seq) return;
        this.#overlayInflight = null;
        this.#overlayFailed.set(true);
      },
    );
  }

  // ---- 点群のプレビュー(§73.16.2) ----

  /**
   * 当てる条件が崩れたら判定を外す(入切を切ったときは覚えも捨てる)。当てたい判定の鍵(bundle と区画の塗りの鍵の並び)が替われば 400 ms の待ちを始め直す。
   * 書き出しの間は新しく作らず、今の判定を保つ。
   */
  #applyCloud(input: PreviewInput): void {
    if (!cloudActive(input)) {
      const cancel = this.#cloudCancelFor(input);
      this.#stopCloud(!input.cloudOn);
      cancel?.();
      return;
    }
    const sig = cloudSignature(input.handle!, cloudEntries(input.effective));
    if (sig !== this.#cloudSig) {
      this.#cloudSig = sig;
      this.#cloudNeeded = true;
      this.#cloudRetried = false;
      this.#stopCloudTimer();
    }
    if (input.exporting) {
      this.#stopCloudTimer();
      if (this.#cloudResume) {
        this.#cloudResume = false;
        this.#cloudNeeded = true;
      }
      return;
    }
    if (this.#cloudNeeded && this.#cloudCancelTimer === null) this.#startCloudTimer();
  }

  /**
   * 待っている点群のプレビューの頼みを main で取り消す送りを返す(待っていない・bundle が替わった・機能の口が偽なら null)。
   * ヘルパーは急ぐ頼みを 1 つずつ割り込まずに処理するので、要らなくなった集めを走らせ続けると、後のパノラマのプレビュー・重ね表示を待たせる。
   * 送りは空の列の maskCloudPreview で、その応えは採らない(待ちの印は呼ぶ側が先に消すので、元の頼みの aborted も頼み直しにしない)。
   */
  #cloudCancelFor(input: PreviewInput): (() => void) | null {
    const handle = this.#site?.handle ?? null;
    if (this.#cloudInflight === null || !input.enabled || handle === null || handle !== input.handle) return null;
    return () => void this.#deps.bridge.maskCloudPreview(handle, []).catch(() => undefined);
  }

  /**
   * 判定を外して待ち・頼みを捨てる(待つ応えは採らない)。drop なら覚えた塗り方も捨てる(入切を切・bundle を替える)。
   * main への取り消し(空の列の maskCloudPreview。#cloudCancelFor)は呼ぶ側が送る。bundle を替えたときは main がヘルパーを止めるので送らない。
   */
  #stopCloud(drop: boolean): void {
    this.#stopCloudTimer();
    this.#cloudSig = null;
    this.#cloudNeeded = false;
    this.#cloudResume = false;
    this.#cloudRetried = false;
    this.#cloudInflight = null;
    this.#cloudBusy.set(false);
    this.#cloudFailed.set(false);
    if (this.#cloudJudge() !== null) this.#cloudJudge.set(null);
    if (drop) {
      this.#cloudPaints.clear();
      this.#cloudInvalid.clear();
    }
  }

  #startCloudTimer(): void {
    this.#cloudCancelTimer = this.#schedule(() => {
      this.#cloudCancelTimer = null;
      // 時計が effect より先に鳴ったときは、入力を読み直して、当てる条件が崩れた・中身が替わったなら作らずに印を残す。
      const input = untracked(() => this.#input());
      if (!cloudActive(input) || input.exporting || input.handle !== this.#site?.handle) return;
      const entries = cloudEntries(input.effective);
      const sig = cloudSignature(input.handle!, entries);
      if (sig !== this.#cloudSig) return;
      this.#runCloud(input, sig, entries);
    }, MASK_PREVIEW_DEBOUNCE_MS);
  }

  #stopCloudTimer(): void {
    this.#cloudCancelTimer?.();
    this.#cloudCancelTimer = null;
  }

  /**
   * 集めの要る区画の塗り方が全部そろっていればすぐ判定を作る。足りなければ足りない鍵だけを(同じ鍵は 1 度)頼み、届いてから作る(前の判定はそのまま)。
   * 前の頼みは main が取り消す。頼むものが無くなったのに前の頼みが走っていれば、main で取り消す(#cloudCancelFor)。
   * 失敗は、集めの要らない区画と覚えた塗り方で作り、残りは塗らず、cloudPreviewFailed を立てる(同じ入力では頼み直さない)。
   */
  #runCloud(input: PreviewInput, sig: string, entries: readonly CloudEntry[]): void {
    const handle = input.handle!;
    this.#cloudNeeded = false;
    this.#cloudResume = false;
    this.#cloudFailed.set(false);
    const asks = entries.filter((e, i) => e.collect && !this.#cloudPaints.has(e.key) && !this.#cloudInvalid.has(e.key) && entries.findIndex((m) => m.key === e.key) === i);
    if (asks.length === 0) {
      // 区画を消した・ぼかしを切り取りに替えたなどで集めが要らなくなった: 走っている集めを取り消す(待ちの印を先に消すので、その応えは採らない)。
      const cancel = this.#cloudCancelFor(input);
      this.#cloudInflight = null;
      this.#cloudBusy.set(false);
      cancel?.();
      this.#makeCloudJudge(entries);
      return;
    }
    const seq = ++this.#cloudSeq;
    this.#cloudInflight = seq;
    this.#cloudBusy.set(true);
    const settle = (): boolean => {
      if (this.#cloudInflight !== seq) return false;
      this.#cloudInflight = null;
      this.#cloudBusy.set(false);
      return true;
    };
    this.#deps.bridge.maskCloudPreview(handle, asks.map((e) => ({ key: e.key, volume: e.volume }))).then(
      (r) => {
        if (!settle()) return;
        if (!r.ok && r.error.kind === 'aborted') {
          // main が取りやめた: 書き出しの後に頼む。書き出しの間でなければ 1 回だけ頼み直す(また取りやめなら次の替わりまで待つ)。
          this.#cloudResume = true;
          if (!this.#cloudRetried && !untracked(() => this.#input()).exporting) {
            this.#cloudRetried = true;
            this.#cloudNeeded = true;
            if (this.#cloudCancelTimer === null) this.#startCloudTimer();
          }
          return;
        }
        if (r.ok) {
          this.#cloudRetried = false;
          for (const p of r.value.paints) this.#cloudPaints.set(p.key, volumePaintOf(p));
          for (const key of r.value.invalid) this.#cloudInvalid.add(key);
        } else this.#cloudFailed.set(true);
        // 待つ間に中身が替わっていれば作らない(替わった分の待ちが、覚えた塗り方で作る)。
        if (this.#cloudSig === sig) this.#makeCloudJudge(entries);
      },
      () => {
        if (!settle()) return;
        this.#cloudFailed.set(true);
        if (this.#cloudSig === sig) this.#makeCloudJudge(entries);
      },
    );
  }

  /** 判定を作って当て、今の区画に無い鍵の覚えを捨てる。塗り方の無い集めの要る区画(求められなかった)はそのまま描く。区画が無ければ判定を外す。 */
  #makeCloudJudge(entries: readonly CloudEntry[]): void {
    const used = new Set(entries.map((e) => e.key));
    for (const key of [...this.#cloudPaints.keys()]) if (!used.has(key)) this.#cloudPaints.delete(key);
    for (const key of [...this.#cloudInvalid]) if (!used.has(key)) this.#cloudInvalid.delete(key);
    this.#cloudJudge.set(entries.length === 0 ? null : new CloudPreviewJudge(entries.map((e) => e.planned), entries.map((e) => (e.collect ? this.#cloudPaints.get(e.key) : localCloudPaint(e.planned)))));
  }
}

/** 数の姿(done が total に届いたら done の姿)。 */
function countOf(done: number, total: number, found: readonly number[], unreadable: number): MaskCount {
  return done >= total ? { kind: 'done', total, found, unreadable } : { kind: 'counting', done, total, found, unreadable };
}

/** 1 地点ぶんの足し(done・total は知らせの値、found・unreadable は足す)。 */
function added(prev: MaskCount | undefined, row: MaskCountRow): MaskCount {
  const found = prev === undefined ? row.found : [...prev.found, ...row.found];
  return countOf(row.done, row.total, found, (prev?.unreadable ?? 0) + row.unreadable);
}
