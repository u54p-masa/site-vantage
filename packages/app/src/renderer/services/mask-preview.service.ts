// マスクのプレビューと数え上げ(詳細設計 §73.13、統合の手順 4 の設計 §5.7)。main のマスクのヘルパー(§73.12)に頼むきっかけと、届いた結果の状態を持つ。
// 4b の段 3 では、写るパノラマの数え上げ(§73.13.2)だけを持つ。パノラマのプレビュー・重ね表示・点群のプレビューは後の段で足す。
// 機能の口(capabilities.mask)が偽のサイトでは IPC を 1 つも出さない。ヘルパーが使えない(道具が無い・続けて落ちた)間も頼まない(§73.13.2)。
// Angular の effect を持たない素の部品で、app.config の工場が sync() を effect から呼ぶ(試験は sync() を直に呼ぶ)。
import { computed, signal, untracked, type Signal } from '@angular/core';
import type { Volume } from '../../shared/be-core.ts';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import type { MaskToolsStatus } from '../../shared/mask-api.ts';
import type { MaskCountRow, MaskServiceEvent, MaskServiceState } from '../../shared/mask-service-api.ts';
import { maskShapeOf, sameMaskShape, type MaskShape } from '../../shared/mask-volume.ts';
import type { MaskService } from './mask.service.ts';

/** 新しい形の区画が出てから数え上げを頼むまでの間引き(ms。統合の計画の決めた値。§73.13.2)。 */
export const MASK_COUNT_DEBOUNCE_MS = 500;

/**
 * 区画 1 つの写るパノラマの数(§73.13.2)。found は写る地点の imageId(届いた順)。unreadable はヘルパーが読めなかった地点の数。
 * done の姿の total は数えた地点の数(probe が読む)。
 */
export type MaskCount =
  | { readonly kind: 'counting'; readonly done: number; readonly total: number; readonly found: readonly number[]; readonly unreadable: number }
  | { readonly kind: 'done'; readonly total: number; readonly found: readonly number[]; readonly unreadable: number };

/** プレビューと数え上げを使えない理由(§73.13.2)。notReady はプロジェクトを読めていない、stopped はヘルパーが続けて落ちてあきらめた。 */
export type MaskPreviewBlock = 'notReady' | 'stopped' | NonNullable<MaskToolsStatus['reason']>;

type MaskPreviewBridge = Pick<SiteVantageBridge, 'maskCount' | 'maskCountCancel' | 'maskServiceRetry'>;

export interface MaskPreviewDeps {
  readonly bridge: MaskPreviewBridge;
  readonly mask: Pick<MaskService, 'status' | 'volumes' | 'tools' | 'exportState'>;
  /** 開いているサイト(handle は openHandle、mask は capabilities().mask)。 */
  readonly site: { handle(): number | null; mask(): boolean };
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
  readonly open: boolean;
  readonly block: MaskPreviewBlock | null;
  readonly toolsOk: boolean;
  readonly exporting: boolean;
  readonly volumes: readonly Volume[];
}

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
  readonly #input: Signal<PreviewInput>;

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

  constructor(deps: MaskPreviewDeps) {
    this.#deps = deps;
    this.#schedule = deps.schedule ?? defaultSchedule;
    this.block = computed<MaskPreviewBlock | null>(() => {
      const s = deps.mask.status();
      if (!deps.site.mask() || (s !== 'ready' && s !== 'none')) return 'notReady';
      const tools = deps.mask.tools();
      if (tools !== null && !tools.ok) return tools.reason ?? 'nodeNotFound';
      const state = this.#serviceState();
      if (state === 'stopped') return 'stopped';
      // 道具の確かめ(MaskService.tools)は通ったのに、main が道具を見つけられなかった。理由が分からないので Node が無いとして出す。
      if (state === 'unavailable') return tools?.reason ?? 'nodeNotFound';
      return null;
    });
    this.#input = computed<PreviewInput>(() => ({
      handle: deps.site.handle(),
      enabled: deps.site.mask(),
      open: this.#sectionOpen(),
      block: this.block(),
      toolsOk: deps.mask.tools()?.ok === true,
      exporting: deps.mask.exportState().kind === 'running',
      volumes: deps.mask.volumes(),
    }));
  }

  /** 区画「マスク」を開いている間だけ真にする(app.config の effect が入れる)。 */
  setSectionOpen(open: boolean): void {
    this.#sectionOpen.set(open);
    untracked(() => this.sync());
  }

  /** 入力(サイト・区画の開閉・状態・道具・書き出し・区画の列)に合わせて頼む・取り消す。app.config の effect が呼ぶ。何度呼んでもよい。 */
  sync(): void {
    const input = this.#input();
    untracked(() => this.#apply(input));
  }

  /** 「もう一度試す」(§73.13.3): ヘルパーがあきらめた(stopped)ときだけ、main に起こし直しを頼み、数え直す。 */
  retry(): void {
    const handle = this.#deps.site.handle();
    if (this.#serviceState() !== 'stopped' || handle === null || !this.#deps.site.mask()) return;
    this.#needed = true;
    this.#countFailed.set(false);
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
    const active = input.handle !== null && input.enabled && input.open && input.block === null && input.toolsOk && !input.exporting;
    if (!active) {
      this.#stopTimer();
      if (this.#resume) {
        this.#resume = false;
        this.#needed = true;
      }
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
    this.#seen = seen;
    this.#targets = targets;
    const counts = this.#counts();
    if ([...counts.keys()].some((id) => !seen.has(id))) this.#counts.set(new Map([...counts].filter(([id]) => seen.has(id))));
    if (changed) {
      this.#needed = true;
      this.#stopTimer();
    }
  }

  #startTimer(): void {
    this.#cancelTimer = this.#schedule(() => {
      this.#cancelTimer = null;
      this.#send();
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
    };
    this.#deps.bridge.maskCount(handle, request, this.#targets).then(
      (r) => settle(!r.ok, !r.ok && r.error.kind === 'aborted'),
      () => settle(true, false),
    );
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
