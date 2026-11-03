// 右パネルの「AI のラベル付け」の節の状態(詳細設計 §15.10.1、機能設計 §14.5.2・§14.5.3・§14.5.6)・条件・対象の選び・AiRun の生成と取り消し。状態は signal。
// 節の状態は導入の状態(AiStatusService)と実行の状態から算出する。対象の選びはサイトの世代ごとに持ち、閉じると捨てる。
// サイトの世代が変わる・ログイン状態を失うと実行を取り消し、古い世代の結果は保存も表示もしない(§15.10.2 の破棄)。
import { computed, signal } from '@angular/core';
import { AI_LIMITS, isAiRadius, isAiRatio, isAiThreshold, isTierSetting, type AiBridge, type AiLabelSettings, type AiMethod, type AiPanorama, type AiStatus } from '../../shared/ai-api.ts';
import type { AppSettings, AuthView, SettingsPatch } from '../../shared/bridge-api.ts';
import type { CloudView } from '../view/cloud-view.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';
import type { AiRun, AiRunBridge, AiRunInput, AiRunOutcome, AiRunProgress, AiRunSnapshot, AiRunState } from '../ai/ai-run.ts';
import { pickLabelColor } from '../ai/label-colors.ts';
import type { LabelService } from './label.service.ts';

/** 節の状態(機能設計 §14.5.6 の状態表の行)。plateRunning はプレートの読み取りの実行中(AiStatus.running が plate)、bimRunning は部材の当てはめの実行中(bim)。 */
export type AiSectionKind = 'hidden' | 'listOnly' | 'probing' | 'unusable' | 'usable' | 'preparing' | 'running' | 'saving' | 'saveFailed' | 'updating' | 'plateRunning' | 'bimRunning';

/** 状態表の列。run は実行の操作(none は出さない)、list は一覧の操作(toggleOnly は表示の入切だけ)。 */
export interface AiSectionState {
  readonly kind: AiSectionKind;
  readonly run: 'none' | 'enabled' | 'disabled';
  readonly editable: boolean;
  readonly cancel: boolean;
  readonly list: 'none' | 'full' | 'toggleOnly';
}

export type AiTargetMode = 'selected' | 'all';

/** 実行を押せない理由(押せるなら null)。 */
export type AiRunBlock = 'noSite' | 'noPrompt' | 'noName' | 'noTarget' | 'method' | 'needEnglish' | 'tooLong' | null;

export type AiRunPort = Pick<AiRun, 'run' | 'cancel' | 'retrySave' | 'discard' | 'state' | 'progress' | 'snapshot'>;

/** 印の状態(pano-markers の色の属性)。 */
export type PanoMarkerState = 'normal' | 'selected' | 'current' | 'done';

export interface PanoMarkerItem {
  readonly imageId: number;
  readonly position: readonly [number, number, number];
  readonly state: PanoMarkerState;
}

/** 点の読み取りが使うビューの口(表示が保持しているノードの写しと、表示と共有の読み込み途中の予算)。 */
export type AiReaderView = Pick<CloudView, 'retainedPositions' | 'retainedIndices' | 'loadBudget'>;

/** サービスが使うサイトの口(SiteService)。関数は signal を読む(computed が追従する)。 */
export interface AiLabelSitePort {
  handle(): number | null;
  /** データセットの行(表示中かどうか)。 */
  datasets(): readonly { readonly id: number; readonly visible: boolean }[];
  volumeSources(): FullResSource[];
}

export interface AiLabelServiceDeps {
  readonly bridge: Pick<AiBridge, 'aiPanoramas'>;
  status(): AiStatus | null;
  readonly settings: { settings(): AppSettings; patch(patch: SettingsPatch): Promise<boolean> };
  readonly labels: Pick<LabelService, 'items' | 'usedColors' | 'idByName' | 'reload'>;
  readonly site: AiLabelSitePort;
  /** 1 回の実行を作る(changed は状態と進捗が変わるたびに呼ぶ。view は 3D 表示ができる前は null)。 */
  createRun(input: AiRunInput, changed: () => void, view: AiReaderView | null): AiRunPort;
  /** 同じ名前のラベルを置き換えるか確かめる。 */
  confirmReplace(name: string): Promise<boolean>;
}

/** ASCII の印字できる文字(空白を含む)だけか(機能設計 §14.7。それ以外を含む語は訳す)。 */
export const isPrintableAscii = (text: string): boolean => /^[\x20-\x7e]*$/.test(text);

const ACTIVE_STATES: readonly AiRunState[] = ['preparing', 'running', 'cancelling', 'saving', 'saveFailed'];

/** 状態表の行から列の値。 */
export function sectionState(kind: AiSectionKind, canRun: boolean): AiSectionState {
  switch (kind) {
    case 'hidden':
      return { kind, run: 'none', editable: false, cancel: false, list: 'none' };
    case 'listOnly':
    case 'unusable':
      return { kind, run: 'none', editable: false, cancel: false, list: 'full' };
    case 'probing':
    case 'updating':
    case 'plateRunning':
    case 'bimRunning':
      return { kind, run: 'disabled', editable: true, cancel: false, list: 'full' };
    case 'usable':
      return { kind, run: canRun ? 'enabled' : 'disabled', editable: true, cancel: false, list: 'full' };
    case 'preparing':
    case 'running':
      return { kind, run: 'none', editable: false, cancel: true, list: 'toggleOnly' };
    case 'saving':
      return { kind, run: 'none', editable: false, cancel: false, list: 'toggleOnly' };
    case 'saveFailed':
      return { kind, run: 'disabled', editable: false, cancel: false, list: 'full' };
  }
}

/** 導入の状態と実行の状態から節の状態表の行(実行が優先)。 */
export function sectionKind(status: AiStatus | null, runState: AiRunState | null, hasLabels: boolean): AiSectionKind {
  if (runState !== null) {
    if (runState === 'preparing') return 'preparing';
    if (runState === 'running' || runState === 'cancelling') return 'running';
    if (runState === 'saving') return 'saving';
    if (runState === 'saveFailed') return 'saveFailed';
  }
  if (status === null) return hasLabels ? 'listOnly' : 'hidden';
  if (status.job !== null && status.job.op !== 'remove') return 'updating';
  // 未導入は調べの前でも未導入の行(機能設計 §14.5.6)。調べ中の欄を一度描いて消すことをしない。
  if (!status.installed) return hasLabels ? 'listOnly' : 'hidden';
  // 実行は AI のラベル付けとプレートの読み取りを合わせて 1 つずつ(§14.5.6 の最後の行)。
  if (status.running === 'plate' && status.judgement !== 'notInstalled') return 'plateRunning';
  if (status.running === 'bim' && status.judgement !== 'notInstalled') return 'bimRunning';
  switch (status.judgement) {
    case 'notInstalled':
      return hasLabels ? 'listOnly' : 'hidden';
    case 'probing':
      return 'probing';
    case 'unusable':
      return 'unusable';
    case 'usable':
      return 'usable';
  }
}

export class AiLabelService {
  readonly #deps: AiLabelServiceDeps;
  /** サイトの世代(開閉・ログイン状態の喪失で進める)。 */
  #generation = 0;
  /** ラベルの worker への通知の世代(実行ごとに進める)。 */
  #runGeneration = 0;
  #run: AiRunPort | null = null;
  #nameEdited = false;
  #lastSnapshot: AiRunSnapshot | null = null;
  #view: AiReaderView | null = null;

  readonly prompt = signal('');
  readonly name = signal('');
  readonly targetMode = signal<AiTargetMode>('selected');
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly panoramas = signal<readonly AiPanorama[]>([]);
  /** 実行の状態(実行が無ければ null)と進捗。 */
  readonly runState = signal<AiRunState | null>(null);
  readonly progress = signal<AiRunProgress | null>(null);
  /** 直前の実行の結果の行(無ければ null)。 */
  readonly outcome = signal<AiRunOutcome | null>(null);

  readonly status = computed(() => this.#deps.status());
  readonly conditions = computed<AiLabelSettings>(() => this.#deps.settings.settings().aiLabel);
  readonly method = computed<AiMethod>(() => this.conditions().method);
  /** 対象にできるパノラマ(表示中のデータセットに属し、非表示でないもの)。 */
  readonly markers = computed<readonly AiPanorama[]>(() => {
    const shown = new Set(this.#deps.site.datasets().filter((d) => d.visible).map((d) => d.id));
    return this.panoramas().filter((p) => !p.hidden && shown.has(p.datasetId));
  });
  /** 実行の対象(選んだパノラマは選んだ順、全パノラマは一覧の順)。 */
  readonly targets = computed<readonly AiPanorama[]>(() => {
    const markers = this.markers();
    if (this.targetMode() === 'all') return markers;
    const byId = new Map(markers.map((m) => [m.imageId, m]));
    return [...this.selected()].map((id) => byId.get(id)).filter((m): m is AiPanorama => m !== undefined);
  });
  readonly runBlock = computed<AiRunBlock>(() => {
    const status = this.status();
    const method = this.method();
    const prompt = this.prompt().trim();
    if (this.#deps.site.handle() === null) return 'noSite';
    if (prompt === '') return 'noPrompt';
    if (prompt.length > (method === 'word' ? AI_LIMITS.wordMax : AI_LIMITS.sentenceMax) || this.name().trim().length > AI_LIMITS.labelNameMax) return 'tooLong';
    if (this.name().trim() === '') return 'noName';
    if (this.targets().length === 0) return 'noTarget';
    const modes = status?.modes ?? [];
    if (!modes.includes(method)) return 'method';
    // 英字以外の語は文の指示(Qwen3-VL)で訳すので、文の指示を使えなければ始めない。
    if (method === 'word' && !isPrintableAscii(prompt) && !modes.includes('sentence')) return 'needEnglish';
    return null;
  });
  readonly section = computed<AiSectionState>(() => sectionState(sectionKind(this.status(), this.runState(), this.#deps.labels.items().length > 0), this.runBlock() === null));
  /** 3D 表示の印(選んでいない・選んだ・今のパノラマ・済み)。 */
  readonly markerItems = computed<readonly PanoMarkerItem[]>(() => {
    const p = this.progress();
    const running = this.runState() !== null;
    const finished = new Set(p?.finished ?? []);
    const selected = this.targetMode() === 'all' ? null : this.selected();
    return this.markers().map((m) => ({
      imageId: m.imageId,
      position: m.position,
      state: running && p?.current === m.imageId ? 'current' : running && finished.has(m.imageId) ? 'done' : selected === null || selected.has(m.imageId) ? 'selected' : 'normal',
    }));
  });

  constructor(deps: AiLabelServiceDeps) {
    this.#deps = deps;
  }

  /** 3D 表示ができた(閉じたら null)。 */
  attachView(view: AiReaderView | null): void {
    this.#view = view;
  }

  // ---- 入力 ----

  setPrompt(text: string): void {
    if (!this.section().editable) return;
    this.prompt.set(text);
    // 名前を手で直していなければ、指示の先頭 64 字に追従する。
    if (!this.#nameEdited) this.name.set(text.slice(0, AI_LIMITS.labelNameMax));
  }

  setName(text: string): void {
    if (!this.section().editable) return;
    this.#nameEdited = true;
    this.name.set(text);
  }

  setMethod(method: AiMethod): void {
    if (!this.section().editable || (this.status()?.modes ?? []).every((m) => m !== method)) return;
    void this.#deps.settings.patch({ aiLabel: { method } });
  }

  /** 詳細の条件を変える。範囲の外は受けず偽。 */
  setConditions(patch: Partial<Pick<AiLabelSettings, 'radius' | 'ratio' | 'threshold' | 'tier'>>): boolean {
    if (!this.section().editable) return false;
    if (patch.radius !== undefined && !isAiRadius(patch.radius)) return false;
    if (patch.ratio !== undefined && !isAiRatio(patch.ratio)) return false;
    if (patch.threshold !== undefined && !isAiThreshold(patch.threshold)) return false;
    if (patch.tier !== undefined && !isTierSetting(patch.tier)) return false;
    void this.#deps.settings.patch({ aiLabel: patch });
    return true;
  }

  setTargetMode(mode: AiTargetMode): void {
    if (this.section().editable) this.targetMode.set(mode);
  }

  /** 印を押した: 選んだパノラマを対象にしているときだけ選ぶ・外す。 */
  toggle(imageId: number): void {
    if (!this.section().editable || this.targetMode() !== 'selected' || !this.markers().some((m) => m.imageId === imageId)) return;
    const next = new Set(this.selected());
    if (next.has(imageId)) next.delete(imageId);
    else next.add(imageId);
    this.selected.set(next);
  }

  clearSelection(): void {
    if (this.section().editable) this.selected.set(new Set());
  }

  /** データセットの表示が変わった: 印から外れたパノラマを選びから外す(表示に戻しても選びは戻さない)。 */
  syncDatasets(): void {
    const ids = new Set(this.markers().map((m) => m.imageId));
    const current = this.selected();
    if ([...current].every((id) => ids.has(id))) return;
    this.selected.set(new Set([...current].filter((id) => ids.has(id))));
  }

  // ---- サイトとログイン ----

  /** 開いているサイトが変わった(閉じたら null): 実行を取り消し、選びと結果を捨て、パノラマの一覧を読む。 */
  async siteChanged(handle: number | null): Promise<void> {
    this.#abandon();
    this.selected.set(new Set());
    this.panoramas.set([]);
    this.outcome.set(null);
    if (handle === null) return;
    const generation = this.#generation;
    const result = await this.#deps.bridge.aiPanoramas(handle);
    if (generation !== this.#generation || !result.ok) return;
    this.panoramas.set(result.value);
  }

  /** ログインの状態(auth:changed)。ログイン済みでなくなれば実行を取り消す。 */
  authChanged(auth: AuthView | null): void {
    if (auth?.state !== 'loggedIn' && this.#run !== null) {
      this.#abandon();
      this.outcome.set(null);
    }
  }

  /** 実行を取り消して世代を進める(古い世代の結果は保存も表示もしない)。保存の失敗の結果は捨てる。 */
  #abandon(): void {
    this.#generation++;
    const run = this.#run;
    if (run === null) return;
    if (run.state === 'saveFailed') {
      run.discard();
      this.#clearRun(run);
      return;
    }
    run.cancel();
  }

  // ---- 実行 ----

  async run(): Promise<void> {
    const status = this.status();
    if (this.section().run !== 'enabled' || status === null) return;
    const handle = this.#deps.site.handle();
    if (handle === null) return;
    const name = this.name().trim();
    const generation = this.#generation;
    const replaceId = this.#deps.labels.idByName(name);
    if (replaceId !== null && !(await this.#deps.confirmReplace(name))) return;
    if (generation !== this.#generation || this.section().run !== 'enabled') return;
    const items = this.#deps.labels.items();
    const replaced = items.find((i) => i.row.id === replaceId);
    const color = replaced?.row.color ?? pickLabelColor(this.#deps.labels.usedColors(), items.length);
    const c = this.conditions();
    const input: AiRunInput = {
      handle,
      generation: ++this.#runGeneration,
      method: c.method,
      prompt: this.prompt().trim(),
      name,
      color,
      conditions: { radius: c.radius, ratio: c.ratio, threshold: c.threshold },
      targets: this.targets().map((t) => ({ imageId: t.imageId, datasetId: t.datasetId, position: t.position })),
      sources: this.#deps.site.volumeSources(),
      replaceId,
      status,
    };
    let run: AiRunPort | null = null;
    run = this.#deps.createRun(
      input,
      () => {
        if (run !== null && this.#run === run) this.#sync(run);
      },
      this.#view,
    );
    this.#run = run;
    this.outcome.set(null);
    this.#sync(run);
    const outcome = await run.run();
    this.#finish(run, outcome, generation);
  }

  #finish(run: AiRunPort, outcome: AiRunOutcome, generation: number): void {
    if (this.#run !== run) return;
    this.#lastSnapshot = run.snapshot();
    // サイトの世代が変わった後の結果は出さない。
    if (generation !== this.#generation) {
      if (outcome.kind === 'saveFailed') run.discard();
      this.#clearRun(run);
      return;
    }
    if (outcome.kind === 'cancelled') {
      this.#clearRun(run);
      return;
    }
    this.outcome.set(outcome);
    if (outcome.kind === 'saveFailed') {
      this.#sync(run);
      return;
    }
    this.#clearRun(run);
    if (outcome.kind === 'saved') void this.#deps.labels.reload();
  }

  #clearRun(run: AiRunPort): void {
    if (this.#run !== run) return;
    this.#run = null;
    this.runState.set(null);
    this.progress.set(null);
  }

  #sync(run: AiRunPort): void {
    this.runState.set(run.state);
    this.progress.set(run.progress);
    this.#lastSnapshot = run.snapshot();
  }

  /** 取り消す(準備・実行中だけ)。ai:cancel の戻りと worker の終わりがそろうまで待つ。 */
  async cancel(): Promise<void> {
    const done = this.#run?.cancel() ?? null;
    if (done !== null) await done;
  }

  /** 保存の失敗の後、保存だけをやり直す。 */
  async retrySave(): Promise<void> {
    const run = this.#run;
    const retry = run?.retrySave() ?? null;
    if (run === null || retry === null) return;
    const generation = this.#generation;
    this.#sync(run);
    this.#finish(run, await retry, generation);
  }

  /** 保存の失敗の結果を捨てる。 */
  discardResult(): void {
    const run = this.#run;
    if (run === null || run.state !== 'saveFailed') return;
    run.discard();
    this.outcome.set(null);
    this.#clearRun(run);
  }

  /** 試験の読み取りの口 aiRun() の値(実行が無く、前の実行も無ければ null)。 */
  probe(): AiRunSnapshot | null {
    return this.#run?.snapshot() ?? this.#lastSnapshot;
  }
}
