// 重なりの整理のレンダラの側(詳細設計 §74.5、統合の手順 4 の設計 §5.12)。入切(設定の cloudOverlap)・始める・隠したデータセット・勝ちの表を引く・
// 進み具合と知らせ・表示設定の吹き出しの行・試験の口を持つ。bundle-editor の renderer/services/cloud-overlap.service.ts(入切と進み具合)を移して広げたもの。
// 機能の口(capabilities.overlap)が偽のサイト(IVION)では overlap: の IPC を 1 つも出さない。
// Angular の effect を持たない素の部品で、app.config の工場が sync() を effect から、event() を onOverlap から呼ぶ(試験は直に呼ぶ)。
import { computed, signal, type Signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { OverlapEvent, OverlapState } from '../../shared/overlap-api.ts';
import { WinnerTable } from '../../shared/overlap-table.ts';
import type { CloudOverlapProbe } from '../../shared/test-probe.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import type { SettingsService } from './settings.service.ts';

/** 表示設定の吹き出しの「重なりの整理」の行(§74.5.2)。status は数えている間・数えない・止まったときだけ(数え終えた・まだ知らせが無ければ null)。 */
export interface OverlapRow {
  readonly on: boolean;
  readonly status: { readonly kind: 'counting'; readonly percent: number } | { readonly kind: 'tooMany' } | { readonly kind: 'stopped' } | null;
}

type OverlapBridge = Pick<SiteVantageBridge, 'overlapStart' | 'overlapHidden' | 'overlapTable'>;

export interface CloudOverlapDeps {
  readonly bridge: OverlapBridge;
  /** 開いているサイト(handle は openHandle、overlap は capabilities().overlap、datasets は SiteService.datasets)。 */
  readonly site: { handle(): number | null; overlap(): boolean; datasets(): readonly { readonly id: number; readonly visible: boolean }[] };
  /** 設定(cloudOverlap を読み書きする)。 */
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
}

/** 状態 → 行の status(§74.5.2)。preparing・counting は入切によらず「数え中」、done は出さない。overlapStart が失敗した(知らせが来ない)なら「止まった」。 */
function rowStatus(state: OverlapState | null, percent: number, startFailed: boolean): OverlapRow['status'] {
  if (startFailed) return { kind: 'stopped' };
  if (state === 'preparing' || state === 'counting') return { kind: 'counting', percent };
  if (state === 'tooMany') return { kind: 'tooMany' };
  if (state === 'stopped') return { kind: 'stopped' };
  return null;
}

export class CloudOverlapService {
  readonly #deps: CloudOverlapDeps;
  /** 重なりの整理を当てるか(アプリ全体で 1 つ。設定の cloudOverlap)。 */
  readonly enabled: Signal<boolean>;
  readonly #state = signal<OverlapState | null>(null);
  /** 今の handle の最後の知らせの状態(まだ無ければ null)。 */
  readonly state: Signal<OverlapState | null> = this.#state.asReadonly();
  readonly #percent = signal(0);
  /** 今の handle の最後の知らせの進み具合(0〜100)。 */
  readonly percent: Signal<number> = this.#percent.asReadonly();
  readonly #judge = signal<OverlapJudge | null>(null);
  /** 点群に当てる判定(引いた最後の表。無ければ null。viewport の effect が CloudView.setOverlapJudge へ渡す)。 */
  readonly judge: Signal<OverlapJudge | null> = this.#judge.asReadonly();
  /** 吹き出しの行(機能の口が偽なら null で、行を出さない)。 */
  readonly row: Signal<OverlapRow | null>;
  /**
   * 判定がまだ決まっていないか(§74.5.1。簡易物理の索引が待つ。§65.5.1)。機能の口が真で開いていて入のとき、追っている handle が開いている handle と違う、
   * 始められなかったのでない限り数え終えていない(知らせが無い・preparing・counting)、または表を引いている途中なら真。
   * 数え終えた(done)・止まった(stopped・tooMany)・始められなかった後で表を引いていなければ偽で、そのときの judge() が最後の判定(null もある)。切・IVION では偽。
   */
  readonly pending: Signal<boolean>;

  /** 追っている handle(機能の口が偽・閉じていれば null)。 */
  #handle: number | null = null;
  /** pending が見る写し(追っている handle・表を引いているか・overlapStart が失敗したか)。 */
  readonly #tracked = signal<number | null>(null);
  readonly #pullingNow = signal(false);
  readonly #startFailed = signal(false);
  /** handle を追い直すたびに進める番号(前の handle の表の応えを捨てる)。 */
  #epoch = 0;
  /** この handle で overlapStart を送ったか。 */
  #started = false;
  /** この handle で最後に送った隠した id の列(読み取りプロセスは何も隠さずに始まるので、初めは空)。送れなかったら null(次の sync で送り直す)。 */
  #hiddenKey: string | null = '';
  /** 知らせで見た最も新しい世代。 */
  #wanted = 0;
  /** overlap:table を待っているか。 */
  #pulling = false;
  /** 待っている間に新しい世代の知らせが来たか(引き終えた後にもう 1 度だけ引く)。 */
  #again = false;
  /** 最初の counting・done の知らせの levelsDone(キャッシュから読み直した段の数。試験の口)。 */
  #resumedLevels: number | null = null;
  #levelsTotal = 0;

  constructor(deps: CloudOverlapDeps) {
    this.#deps = deps;
    this.enabled = computed(() => deps.settings.settings().cloudOverlap);
    this.row = computed(() => (deps.site.overlap() ? { on: this.enabled(), status: rowStatus(this.#state(), this.#percent(), this.#startFailed()) } : null));
    this.pending = computed(() => {
      const handle = deps.site.handle();
      if (!deps.site.overlap() || handle === null || !this.enabled()) return false;
      if (this.#tracked() !== handle) return true;
      if (this.#pullingNow()) return true;
      const state = this.#state();
      return !this.#startFailed() && state !== 'done' && state !== 'stopped' && state !== 'tooMany';
    });
  }

  /**
   * サイト・入切・隠したデータセットに合わせる(§74.5.1)。handle が替われば判定と状態を捨てる。隠した行の id が変わるたび(入切によらず)overlapHidden を送り、
   * 入のときだけ handle ごとに 1 度 overlapStart を送る(切にしても止めない)。どちらも失敗(Result の誤り・例外)なら、次の sync(入切・隠し方の替わり)で送り直す。
   */
  sync(): void {
    const handle = this.#deps.site.overlap() ? this.#deps.site.handle() : null;
    if (handle !== this.#handle) this.#follow(handle);
    if (handle === null) return;
    const hidden = this.#deps.site
      .datasets()
      .filter((d) => !d.visible)
      .map((d) => d.id)
      .sort((a, b) => a - b);
    const key = hidden.join(',');
    if (key !== this.#hiddenKey) {
      this.#hiddenKey = key;
      const epoch = this.#epoch;
      // 送れなければ、その後に列が替わっていない限り、次の sync で今の列を送り直す。
      const failed = (): void => {
        if (epoch === this.#epoch && this.#hiddenKey === key) this.#hiddenKey = null;
      };
      void this.#deps.bridge.overlapHidden(handle, hidden).then((r) => {
        if (!r.ok) failed();
      }, failed);
    }
    if (!this.#started && this.enabled()) {
      this.#started = true;
      this.#startFailed.set(false);
      const epoch = this.#epoch;
      // 始められなければ知らせは来ないので、判定を待たせず(pending を偽にする)、行に「止まった」を出し、次の sync で送り直す。
      const failed = (): void => {
        if (epoch !== this.#epoch) return;
        this.#startFailed.set(true);
        this.#started = false;
      };
      void this.#deps.bridge.overlapStart(handle).then((r) => {
        if (!r.ok) failed();
      }, failed);
    }
  }

  /** main の知らせ(§74.5.1)。別の handle のものは捨てる。世代が持っている表より新しければ表を引く。 */
  event(e: OverlapEvent): void {
    if (this.#handle === null || e.handle !== this.#handle) return;
    // 知らせが来たなら数えは始まっている(overlapStart の応えが失敗でも、main の側で始まった後の IPC の誤りなど)。「止まった」を消す。
    this.#startFailed.set(false);
    this.#state.set(e.state);
    this.#percent.set(e.percent);
    this.#levelsTotal = e.levelsTotal;
    if (this.#resumedLevels === null && (e.state === 'counting' || e.state === 'done')) this.#resumedLevels = e.levelsDone;
    if (e.generation > this.#wanted) this.#wanted = e.generation;
    this.#pull();
  }

  /** 入切を設定へ書く(今と同じなら書かない)。 */
  setEnabled(on: boolean): void {
    if (on !== this.enabled()) void this.#deps.settings.patch({ cloudOverlap: on });
  }

  /** 試験の口(§74.5.4)。state はまだ知らせが無ければ 'off'、generation は当てている表の世代(無ければ 0)。 */
  probe(): Omit<CloudOverlapProbe, 'applied' | 'marked' | 'dropped'> {
    return { on: this.enabled(), state: this.#state() ?? 'off', percent: this.#percent(), generation: this.#generation(), resumedLevels: this.#resumedLevels, levelsTotal: this.#levelsTotal };
  }

  #setPulling(on: boolean): void {
    this.#pulling = on;
    this.#pullingNow.set(on);
  }

  #generation(): number {
    return this.#judge()?.generation ?? 0;
  }

  /** 追う handle を替える(判定・状態・始めた印・隠した列・引いている表を捨てる)。 */
  #follow(handle: number | null): void {
    this.#handle = handle;
    this.#tracked.set(handle);
    this.#startFailed.set(false);
    this.#epoch++;
    this.#started = false;
    this.#hiddenKey = '';
    this.#wanted = 0;
    this.#setPulling(false);
    this.#again = false;
    this.#resumedLevels = null;
    this.#levelsTotal = 0;
    this.#state.set(null);
    this.#percent.set(0);
    this.#judge.set(null);
  }

  /**
   * 知らせの世代が持っている表より新しければ overlap:table で引く(§74.5.1)。待っている間に来たら、引き終えた後にもう 1 度だけ引く。
   * 失敗(閉じるのと競った aborted など)は捨てる(知らせも引き直しもしない。次の知らせで引く)。表が無ければ判定は null のまま(build を呼ばない)。
   */
  #pull(): void {
    const handle = this.#handle;
    if (handle === null || this.#wanted <= this.#generation()) return;
    if (this.#pulling) {
      this.#again = true;
      return;
    }
    this.#setPulling(true);
    this.#again = false;
    const epoch = this.#epoch;
    void this.#deps.bridge.overlapTable(handle).then(
      (r) => {
        if (epoch !== this.#epoch) return;
        this.#setPulling(false);
        if (!r.ok) {
          this.#again = false;
          return;
        }
        const view = r.value;
        if (view !== null && view.generation > this.#generation()) this.#judge.set({ generation: view.generation, grid: view.grid, table: new WinnerTable(view.table) });
        if (this.#again) {
          this.#again = false;
          this.#pull();
        }
      },
      () => {
        if (epoch !== this.#epoch) return;
        this.#setPulling(false);
        this.#again = false;
      },
    );
  }
}

/** 判定を渡す先(CloudView)。 */
export interface OverlapJudgeTarget {
  setOverlapJudge(judge: OverlapJudge | null): void;
}

/**
 * 判定を CloudView へ渡す(§74.5.3)。handle が替わった・閉じたら、先に null を渡して前の handle の印と世代を外す
 * (新しい handle の最初の表の世代が、ノードに押した前の handle の世代と重なって古い印が残らないように。§74.4.3)。
 */
export class OverlapJudgeLink {
  #handle: number | null = null;

  apply(view: OverlapJudgeTarget | null, handle: number | null, judge: OverlapJudge | null): void {
    if (handle !== this.#handle) {
      this.#handle = handle;
      view?.setOverlapJudge(null);
    }
    view?.setOverlapJudge(judge);
  }
}
