// CAD 変換の部品の状態の写しと操作、直前の変換、変換の札(詳細設計 §67.1.3・§67.6・§67.8.1)。ai-status.service.ts と同じ形で、
// cad:changed・cad:install-progress を唯一の入力にし、自分で推測しない。OcctConvertSwitch のネイティブの口と札の口を兼ねる。
import { signal } from '@angular/core';
import type { CadBridge, CadConvertMethod, CadConvertRecord, CadEngine, CadInstallOp, CadInstallProgress, CadStatus } from '../../shared/cad-api.ts';
import type { OcctFormat, OcctReadResult } from '../../shared/occt-result.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import type { CadBadgePort, NativeCadPort } from '../view/model3d/occt-convert-switch.ts';

export type CadStatusBridge = Pick<CadBridge, 'cadStatus' | 'cadInstall' | 'cadInstallCancel' | 'cadConvert' | 'cadConvertCancel' | 'onCadChanged' | 'onCadInstallProgress'>;

/** 札の状態(§67.8.1)。null は出していない。 */
export type CadBadge =
  | { readonly phase: 'running'; readonly label: string; readonly engine: CadEngine; readonly startedAt: number }
  | { readonly phase: 'done'; readonly label: string; readonly method: CadConvertMethod; readonly ms: number };

/** 直前の変換(設定のダイアログと試験の口に出す)。 */
export interface CadLastConvert extends CadConvertRecord {
  readonly label: string;
}

/** 終わった札を出しておく時間(ミリ秒)。 */
export const CAD_BADGE_DONE_MS = 5000;

export class CadStatusService implements NativeCadPort, CadBadgePort {
  readonly #bridge: CadStatusBridge;
  readonly #now: () => number;
  /** 状態の写し(cad:changed の前は null)。OcctConvertSwitch のネイティブの口として cadUsable で見る。 */
  readonly status = signal<CadStatus | null>(null);
  /** 導入の進み(進行中の導入が無ければ null)。 */
  readonly installProgress = signal<CadInstallProgress | null>(null);
  /** 直前の操作の失敗(無ければ null)。 */
  readonly actionError = signal<ResultError | null>(null);
  /** 設定の CAD 変換の部品のダイアログを出しているか。 */
  readonly dialogOpen = signal(false);
  /** 直前の変換(無ければ null)。 */
  readonly lastConvert = signal<CadLastConvert | null>(null);
  /** 変換の札。 */
  readonly badge = signal<CadBadge | null>(null);
  /** 起動してから変換を始めた回数(ネイティブ・wasm とも badgeStart で 1 増える。変換結果の再利用では増えない。試験の口 §67.9)。 */
  readonly convertCount = signal(0);
  #badgeToken = 0;
  #badgeCancel: (() => void) | null = null;
  #badgeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(bridge: CadStatusBridge, now: () => number = () => Date.now()) {
    this.#bridge = bridge;
    this.#now = now;
    bridge.onCadChanged((status) => this.status.set(status));
    bridge.onCadInstallProgress((progress) => this.installProgress.set(progress));
  }

  /** 今の状態を読む(読めなければ cad:changed を待つ)。main は問われるたびに使用量を測り直す。 */
  async load(): Promise<void> {
    const result = await this.#bridge.cadStatus();
    if (result.ok) this.status.set(result.value);
  }

  /** ダイアログを開く。開くたびに状態を読み直す(未完の片付けと使用量の測り直し。機能設計 §67.9)。 */
  openDialog(): void {
    this.dialogOpen.set(true);
    void this.load();
  }

  closeDialog(): void {
    this.dialogOpen.set(false);
  }

  /** 導入・更新・取り除き。中止(理由 cancelled)は失敗に出さない。 */
  async install(op: CadInstallOp): Promise<void> {
    this.actionError.set(null);
    if (op !== 'remove') this.installProgress.set(null);
    const result = await this.#bridge.cadInstall(op);
    if (!result.ok && result.error.kind !== 'aborted' && result.error.reason !== 'cancelled') this.actionError.set(result.error);
  }

  async cancelInstall(): Promise<void> {
    this.actionError.set(null);
    const result = await this.#bridge.cadInstallCancel();
    if (!result.ok) this.actionError.set(result.error);
  }

  cadConvert(requestId: string, format: OcctFormat, bytes: ArrayBuffer): Promise<Result<OcctReadResult>> {
    return this.#bridge.cadConvert(requestId, format, bytes);
  }

  cadConvertCancel(requestId: string): Promise<Result<void>> {
    return this.#bridge.cadConvertCancel(requestId);
  }

  recordConvert(record: CadConvertRecord, label: string): void {
    this.lastConvert.set({ ...record, label });
  }

  // ---- 札(§67.8.1)。変換が重なったときは後に始まったものが札を取り、前のものの知らせは捨てる ----

  badgeStart(label: string, engine: CadEngine, cancel: () => void): number {
    this.#stopTimer();
    const token = ++this.#badgeToken;
    this.convertCount.update((n) => n + 1);
    this.#badgeCancel = cancel;
    this.badge.set({ phase: 'running', label, engine, startedAt: this.#now() });
    return token;
  }

  badgeEngine(engine: CadEngine, token: number = this.#badgeToken): void {
    const b = this.badge();
    if (token !== this.#badgeToken || b?.phase !== 'running') return;
    this.badge.set({ ...b, engine });
  }

  badgeDone(method: CadConvertMethod, ms: number, token: number = this.#badgeToken): void {
    const b = this.badge();
    if (token !== this.#badgeToken || b === null) return;
    this.#badgeCancel = null;
    this.badge.set({ phase: 'done', label: b.label, method, ms });
    this.#stopTimer();
    this.#badgeTimer = setTimeout(() => {
      this.#badgeTimer = null;
      if (this.badge()?.phase === 'done') this.badge.set(null);
    }, CAD_BADGE_DONE_MS);
  }

  badgeClear(token: number = this.#badgeToken): void {
    if (token !== this.#badgeToken) return;
    this.#stopTimer();
    this.#badgeCancel = null;
    this.badge.set(null);
  }

  /** 札の「中止」(running のときだけ)。預かった取り消しを呼ぶ。 */
  badgeCancel(): void {
    if (this.badge()?.phase !== 'running') return;
    this.#badgeCancel?.();
  }

  #stopTimer(): void {
    if (this.#badgeTimer !== null) clearTimeout(this.#badgeTimer);
    this.#badgeTimer = null;
  }
}
