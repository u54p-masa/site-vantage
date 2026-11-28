// 推論の部品の導入・判定・状態の写し(詳細設計 §15.10.1)。ai:changed を唯一の入力にし、自分で推測しない。導入の操作と進み、token の操作も持つ。
import { signal } from '@angular/core';
import type { AiBridge, AiInstallOp, AiInstallProgress, AiInstallSource, AiStatus } from '../../shared/ai-api.ts';
import type { ErrorKind, ResultError } from '../../shared/result.ts';

export type AiStatusBridge = Pick<AiBridge, 'aiStatus' | 'aiInstall' | 'aiInstallConsent' | 'aiInstallCancel' | 'aiTokenSet' | 'aiTokenClear' | 'aiOpenGuide' | 'aiOpenInstallLog' | 'onAiChanged' | 'onAiInstallProgress'>;

export class AiStatusService {
  readonly #bridge: AiStatusBridge;
  /** 推論の部品の状態の写し(ai:changed の前は null)。 */
  readonly status = signal<AiStatus | null>(null);
  /** 導入の進み(進行中の導入が無ければ null)。 */
  readonly installProgress = signal<AiInstallProgress | null>(null);
  /** 直前の操作の失敗(無ければ null)。 */
  readonly actionError = signal<ResultError | null>(null);
  /** 設定の推論の部品のダイアログを出しているか。 */
  readonly dialogOpen = signal(false);
  /** 今の段を始めた時刻(ms。段の変わった進みを受けた時刻。経過の表示に使う。詳細設計 §15.5.8)。 */
  readonly stageSince = signal<number | null>(null);
  readonly #now: () => number;

  constructor(bridge: AiStatusBridge, now: () => number = Date.now) {
    this.#bridge = bridge;
    this.#now = now;
    bridge.onAiChanged((status) => this.status.set(status));
    bridge.onAiInstallProgress((progress) => {
      if (this.installProgress()?.stage !== progress.stage || this.stageSince() === null) this.stageSince.set(this.#now());
      this.installProgress.set(progress);
    });
  }

  /** 起動のとき今の状態を読む(読めなければ ai:changed を待つ)。 */
  async load(): Promise<void> {
    const result = await this.#bridge.aiStatus();
    if (result.ok && this.status() === null) this.status.set(result.value);
  }

  openDialog(): void {
    this.dialogOpen.set(true);
  }

  closeDialog(): void {
    this.dialogOpen.set(false);
  }

  /** 導入・更新・戻し・取り除き・WSL2 で続ける・古い配布物で続ける。source は導入・更新の源(既定は file)。ファイルの選択を取りやめた aborted は失敗に出さない。 */
  async install(op: AiInstallOp, source: AiInstallSource = 'file'): Promise<void> {
    this.actionError.set(null);
    if (op === 'install' || op === 'update') {
      this.installProgress.set(null);
      this.stageSince.set(null);
    }
    const result = await this.#bridge.aiInstall(op, source);
    if (!result.ok && result.error.kind !== 'aborted') this.actionError.set(result.error);
  }

  async consent(modelIds: readonly string[], agreed: boolean): Promise<void> {
    await this.#call(() => this.#bridge.aiInstallConsent(modelIds, agreed));
  }

  async cancelInstall(): Promise<void> {
    await this.#call(() => this.#bridge.aiInstallCancel());
  }

  /** token を保存する。成功なら null、失敗なら種別。 */
  async setToken(token: string): Promise<ErrorKind | null> {
    return this.#call(() => this.#bridge.aiTokenSet(token));
  }

  async clearToken(): Promise<void> {
    await this.#call(() => this.#bridge.aiTokenClear());
  }

  /** 導入のガイドを開く(詳細設計 §15.5.6)。開けなければ actionError に種別を置く。 */
  async openGuide(): Promise<void> {
    await this.#call(() => this.#bridge.aiOpenGuide());
  }

  /** 導入のログを開く(詳細設計 §15.5.8)。開けなければ actionError に種別を置く。 */
  async openInstallLog(): Promise<void> {
    await this.#call(() => this.#bridge.aiOpenInstallLog());
  }

  async #call(f: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: ResultError }>): Promise<ErrorKind | null> {
    this.actionError.set(null);
    const result = await f();
    if (result.ok) return null;
    this.actionError.set(result.error);
    return result.error.kind;
  }
}
