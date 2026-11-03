// 右パネルの「プレートの読み取り」の節の状態(詳細設計 §16.11.1・§16.12、機能設計 §15.11.2・§15.11.8)・条件・対象の選び・PlateRun の生成と取り消し・保存し直す。状態は signal。
// 節の状態は AiStatus(plates・running の写し)・実行の状態・保存の失敗・データベースの有無から算出する。条件と最後に選んだグループは settings の写し。
// 対象の選び方は AI のラベル付けと同じ(選んだパノラマは AI のラベル付けの節と同じ印の選びを使う。機能設計 §15.11.2)。
// サイトの世代が変わる・ログイン状態を失うと実行を取り消し、古い世代の結果は保存も表示もしない(§16.12.2 の破棄)。
import { computed, signal } from '@angular/core';
import type { AiPanorama, AiStatus } from '../../shared/ai-api.ts';
import type { AppSettings, AuthView, SettingsPatch } from '../../shared/bridge-api.ts';
import { PLATE_LIMITS, isPlateMergeDistance, isPlateRadius, isPlateReadCount, type PlateConditions, type PlateSettings } from '../../shared/plate-api.ts';
import type { GroupDef } from '../../shared/plate-group.ts';
import type { PlateRunProbe } from '../../shared/test-probe.ts';
import type { PlateRun, PlateRunInput, PlateRunOutcome, PlateRunProgress, PlateRunState } from '../plates/plate-run.ts';
import type { FullResSource } from '../volume/full-res-reader.ts';
import type { AiReaderView } from './ai-label.service.ts';

/** 節の状態(機能設計 §15.11.8 の状態表の行)。 */
export type PlateSectionKind = 'hidden' | 'unusable' | 'usable' | 'labelRunning' | 'running' | 'saving' | 'saveFailed';

/** 状態表の列。run は実行の操作(none は出さない)、records は記録の区画を出すか。 */
export interface PlateSectionState {
  readonly kind: PlateSectionKind;
  readonly run: 'none' | 'enabled' | 'disabled';
  /** 条件とグループを変えられる。 */
  readonly editable: boolean;
  readonly cancel: boolean;
  readonly records: boolean;
}

export type PlateTargetMode = 'selected' | 'all';

/** 実行を押せない理由(押せるなら null)。 */
export type PlateRunBlock = 'noSite' | 'noGroup' | 'noTarget' | 'labelRunning' | 'saveFailed' | null;

export type PlateRunPort = Pick<PlateRun, 'run' | 'cancel' | 'retrySave' | 'discard' | 'finishEarly' | 'state' | 'progress' | 'snapshot' | 'canFinishEarly' | 'groupIds'>;

/** サービスが使うサイトの口(SiteService)。 */
export interface PlateSitePort {
  handle(): number | null;
  volumeSources(): FullResSource[];
}

/** 対象の口(AI のラベル付けの印と選び。AiLabelService.markers・selected)。 */
export interface PlateTargetPort {
  markers(): readonly AiPanorama[];
  selected(): ReadonlySet<number>;
}

export interface PlateServiceDeps {
  status(): AiStatus | null;
  readonly settings: { settings(): AppSettings; patch(patch: SettingsPatch): Promise<boolean> };
  /** 有効なグループの一覧(PlateGroupsService.groups)。 */
  groups(): readonly GroupDef[];
  /** データベースに記録があるか(PlateRecordsService.hasRecords)。 */
  hasRecords(): boolean;
  readonly site: PlateSitePort;
  readonly targets: PlateTargetPort;
  /** 1 回の実行を作る(changed は状態と進捗が変わるたびに呼ぶ。view は 3D 表示ができる前は null)。 */
  createRun(input: PlateRunInput, changed: () => void, view: AiReaderView | null): PlateRunPort;
}

const ACTIVE: readonly PlateRunState[] = ['preparing', 'running', 'cancelling'];

/** 状態表の行から列の値。 */
export function plateSectionState(kind: PlateSectionKind, canRun: boolean): PlateSectionState {
  switch (kind) {
    case 'hidden':
      return { kind, run: 'none', editable: false, cancel: false, records: false };
    case 'unusable':
      return { kind, run: 'none', editable: false, cancel: false, records: true };
    case 'usable':
      return { kind, run: canRun ? 'enabled' : 'disabled', editable: true, cancel: false, records: true };
    case 'labelRunning':
      return { kind, run: 'disabled', editable: true, cancel: false, records: true };
    case 'running':
      return { kind, run: 'none', editable: false, cancel: true, records: true };
    case 'saving':
      return { kind, run: 'none', editable: false, cancel: false, records: true };
    case 'saveFailed':
      return { kind, run: 'disabled', editable: false, cancel: false, records: true };
  }
}

/** AiStatus と実行の状態とデータベースの有無から状態表の行(実行が優先)。 */
export function plateSectionKind(status: AiStatus | null, runState: PlateRunState | null, hasRecords: boolean): PlateSectionKind {
  if (runState !== null) {
    if (ACTIVE.includes(runState)) return 'running';
    if (runState === 'committing') return 'saving';
    if (runState === 'saveFailed') return 'saveFailed';
  }
  if (status === null || !status.plates.usable) return hasRecords ? 'unusable' : 'hidden';
  if (status.running === 'label') return 'labelRunning';
  return 'usable';
}

export class PlateService {
  readonly #deps: PlateServiceDeps;
  /** サイトの世代(開閉・ログイン状態の喪失で進める)。 */
  #generation = 0;
  /** プレートの worker への通知の世代(実行ごとに進める)。 */
  #runGeneration = 0;
  #run: PlateRunPort | null = null;
  #lastSnapshot: PlateRunProbe | null = null;
  #view: AiReaderView | null = null;

  readonly targetMode = signal<PlateTargetMode>('selected');
  /** 実行の状態(実行が無ければ null)と進捗。 */
  readonly runState = signal<PlateRunState | null>(null);
  readonly progress = signal<PlateRunProgress | null>(null);
  /** ここまでで終えるを押せるか。 */
  readonly canFinishEarly = signal(false);
  /** 実行に使っているグループ(実行の間と保存の失敗の間。グループの編集を読みだけにする)。 */
  readonly runGroups = signal<ReadonlySet<string>>(new Set());
  /** 直前の実行の結果の行(無ければ null)。 */
  readonly outcome = signal<PlateRunOutcome | null>(null);

  readonly status = computed(() => this.#deps.status());
  readonly settings = computed<PlateSettings>(() => this.#deps.settings.settings().plates);
  readonly conditions = computed<PlateConditions>(() => {
    const s = this.settings();
    return { radius: s.radius, fine: s.fine, readCount: s.readCount, mergeDistanceCm: s.mergeDistanceCm };
  });
  /** 選べるグループ(有効なもの)。 */
  readonly enabledGroups = computed(() => this.#deps.groups().filter((g) => g.enabled));
  /** 選んだグループ(最後に選んだグループのうち有効なもの。選んだ順)。 */
  readonly selectedGroups = computed<readonly string[]>(() => {
    const enabled = new Set(this.enabledGroups().map((g) => g.id));
    return this.settings().lastGroups.filter((id) => enabled.has(id));
  });
  readonly targets = computed<readonly AiPanorama[]>(() => {
    const markers = this.#deps.targets.markers();
    if (this.targetMode() === 'all') return markers;
    const byId = new Map(markers.map((m) => [m.imageId, m]));
    return [...this.#deps.targets.selected()].map((id) => byId.get(id)).filter((m): m is AiPanorama => m !== undefined);
  });
  /** 選んだパノラマの数(印にあるもの)と、サイトの全パノラマの数。 */
  readonly selectedTargetCount = computed(() => {
    const ids = new Set(this.#deps.targets.markers().map((m) => m.imageId));
    return [...this.#deps.targets.selected()].filter((id) => ids.has(id)).length;
  });
  readonly allTargetCount = computed(() => this.#deps.targets.markers().length);
  readonly runBlock = computed<PlateRunBlock>(() => {
    if (this.runState() === 'saveFailed') return 'saveFailed';
    if (this.status()?.running === 'label') return 'labelRunning';
    if (this.#deps.site.handle() === null) return 'noSite';
    if (this.selectedGroups().length === 0) return 'noGroup';
    if (this.targets().length === 0) return 'noTarget';
    return null;
  });
  readonly section = computed<PlateSectionState>(() => plateSectionState(plateSectionKind(this.status(), this.runState(), this.#deps.hasRecords()), this.runBlock() === null));

  constructor(deps: PlateServiceDeps) {
    this.#deps = deps;
  }

  /** 3D 表示ができた(閉じたら null)。 */
  attachView(view: AiReaderView | null): void {
    this.#view = view;
  }

  // ---- 入力 ----

  /** グループを選ぶ・外す(8 個まで)。最後に選んだグループとして保存する。 */
  setGroupSelected(id: string, on: boolean): boolean {
    if (!this.section().editable || !this.enabledGroups().some((g) => g.id === id)) return false;
    const current = this.selectedGroups();
    if (on === current.includes(id)) return true;
    if (on && current.length >= PLATE_LIMITS.selectMax) return false;
    const next = on ? [...current, id] : current.filter((g) => g !== id);
    void this.#deps.settings.patch({ plates: { lastGroups: next } });
    return true;
  }

  /** 詳細の条件を変える。範囲の外は受けず偽。 */
  setConditions(patch: Partial<PlateConditions>): boolean {
    if (!this.section().editable) return false;
    if (patch.radius !== undefined && !isPlateRadius(patch.radius)) return false;
    if (patch.readCount !== undefined && !isPlateReadCount(patch.readCount)) return false;
    if (patch.mergeDistanceCm !== undefined && !isPlateMergeDistance(patch.mergeDistanceCm)) return false;
    if (patch.fine !== undefined && typeof patch.fine !== 'boolean') return false;
    void this.#deps.settings.patch({ plates: patch });
    return true;
  }

  setTargetMode(mode: PlateTargetMode): void {
    if (this.section().editable) this.targetMode.set(mode);
  }

  // ---- サイトとログイン ----

  /** 開いているサイトが変わった: 実行を取り消し、結果を捨てる。 */
  siteChanged(_handle: number | null): void {
    this.#abandon();
    this.outcome.set(null);
  }

  /** ログインの状態(auth:changed)。ログイン済みでなくなれば実行を取り消す。 */
  authChanged(auth: AuthView | null): void {
    if (auth?.state !== 'loggedIn' && this.#run !== null) {
      this.#abandon();
      this.outcome.set(null);
    }
  }

  /** 実行を取り消して世代を進める。保存の失敗の結果は捨てる。 */
  #abandon(): void {
    this.#generation++;
    const run = this.#run;
    if (run === null) return;
    if (run.state === 'saveFailed') {
      void run.discard();
      this.#clearRun(run);
      return;
    }
    void run.cancel();
  }

  // ---- 実行 ----

  async run(): Promise<void> {
    if (this.section().run !== 'enabled') return;
    const handle = this.#deps.site.handle();
    if (handle === null) return;
    const generation = this.#generation;
    const input: PlateRunInput = {
      handle,
      generation: ++this.#runGeneration,
      groupIds: [...this.selectedGroups()],
      conditions: this.conditions(),
      targets: this.targets().map((t) => ({ imageId: t.imageId, datasetId: t.datasetId, position: t.position })),
      sources: this.#deps.site.volumeSources(),
    };
    let run: PlateRunPort | null = null;
    run = this.#deps.createRun(
      input,
      () => {
        if (run !== null && this.#run === run) this.#sync(run);
      },
      this.#view,
    );
    this.#run = run;
    this.runGroups.set(new Set(input.groupIds));
    this.outcome.set(null);
    this.#sync(run);
    const outcome = await run.run();
    this.#finish(run, outcome, generation);
  }

  #finish(run: PlateRunPort, outcome: PlateRunOutcome, generation: number): void {
    if (this.#run !== run) return;
    this.#lastSnapshot = run.snapshot();
    if (generation !== this.#generation) {
      if (outcome.kind === 'saveFailed') void run.discard();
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
  }

  #clearRun(run: PlateRunPort): void {
    if (this.#run !== run) return;
    this.#run = null;
    this.runState.set(null);
    this.progress.set(null);
    this.canFinishEarly.set(false);
    this.runGroups.set(new Set());
  }

  #sync(run: PlateRunPort): void {
    this.runState.set(run.state);
    this.progress.set(run.progress);
    this.canFinishEarly.set(run.canFinishEarly);
    this.#lastSnapshot = run.snapshot();
  }

  /** 取り消す(準備・実行中だけ)。 */
  async cancel(): Promise<void> {
    const done = this.#run?.cancel() ?? null;
    if (done !== null) await done;
  }

  /** ここまでで終える(探すの段階の間だけ)。 */
  finishEarly(): void {
    const run = this.#run;
    if (run !== null && run.finishEarly()) this.#sync(run);
  }

  /** 保存の失敗の後、同じ commit を送り直す。 */
  async retrySave(): Promise<void> {
    const run = this.#run;
    const retry = run?.retrySave() ?? null;
    if (run === null || retry === null) return;
    const generation = this.#generation;
    this.#sync(run);
    this.#finish(run, await retry, generation);
  }

  /** 保存の失敗の結果を捨てる(plates:discard)。 */
  async discardResult(): Promise<void> {
    const run = this.#run;
    if (run === null || run.state !== 'saveFailed') return;
    const done = run.discard();
    this.outcome.set(null);
    this.#clearRun(run);
    if (done !== null) await done;
  }

  /** 試験の読み取りの口 plateRun() の値(実行が無く、前の実行も無ければ null)。 */
  probe(): PlateRunProbe | null {
    return this.#run?.snapshot() ?? this.#lastSnapshot;
  }
}
