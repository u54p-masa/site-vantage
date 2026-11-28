// 設定の「推論の部品」のダイアログ(機能設計 §14.5.7、詳細設計 §15.10.1)。_base.scss の .modal で出し、Escape と枠の外の押下で閉じる。
// 状態・操作(導入・更新・前の版に戻す・取り除く・中止)・導入の前の点検・形の確かめ(WSL2 で導入する / やめる)・ライセンスの同意・Hugging Face の token を持つ。
// 値の正は main(ai:changed・ai:install-progress)で、ここは写しを出して操作を送るだけ。token の値は出さない。
// ライセンスの原文は既定のブラウザで開く口が橋に無いので、URL を文字で出す(設計へのフィードバック)。
// 同梱の版の操作・古さの問い・ガイドのリンク(機能設計 §14.5.7、詳細設計 §15.5.6)。勧める操作を主のボタンにする。
// 進みの行は段の名前(done / total)・段の経過・ログを開く操作と、その下の段の中の細かい進み(詳細設計 §15.5.8)。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { AI_LIMITS, type AiConsentModel, type AiInstallDetail, type AiInstallOp, type AiInstallProgress, type AiInstallSource, type AiStatus, bundledOffer } from '../../shared/ai-api.ts';
import { AiStatusService } from '../services/ai-status.service.ts';
import { I18nService } from '../services/i18n.service.ts';

/** token の形(8〜256 字、英数字・_・- だけ。§15.9.1)。 */
export const isTokenText = (v: string): boolean => v.length >= AI_LIMITS.tokenMin && v.length <= AI_LIMITS.tokenMax && /^[A-Za-z0-9_-]+$/.test(v);

/** 段の経過(ms)を mm:ss(1 時間からは h:mm:ss)にする。負は 0。 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`;
}

/** 段の中の細かい進みの文言の鍵と引数(aiLabel.install.detail.<種別>。詳細設計 §15.5.8)。欠けた引数は ?・0 で埋める。 */
export function detailMessage(d: AiInstallDetail): { readonly key: string; readonly params: Readonly<Record<string, string | number>> } {
  return {
    key: `aiLabel.install.detail.${d.kind}`,
    params: { name: d.name ?? '?', size: d.sizeMiB === undefined ? '?' : d.sizeMiB.toFixed(1), done: d.done ?? 0, total: d.total ?? 0, percent: Math.floor(d.percent ?? 0) },
  };
}

/** 導入済みかで出す操作。 */
export function installOps(installed: boolean, hasPrevious: boolean): AiInstallOp[] {
  if (!installed) return ['install'];
  return hasPrevious ? ['update', 'rollback', 'remove'] : ['update', 'remove'];
}

/** ダイアログの操作のボタン 1 つ。key は文言の鍵(aiLabel.install.op.<key>)と data-testid の末尾。 */
/** 導入の問いの段のうち、いま答えを待っている箱(詳細設計 §17.7.12)。導入が進行中でなければ出さない。 */
export function askStage(progress: Pick<AiInstallProgress, 'stage' | 'versions'> | null, busy: boolean): 'askWsl' | 'askCpu' | 'askOlder' | null {
  if (progress === null || !busy) return null;
  if (progress.stage === 'askWsl' || progress.stage === 'askCpu') return progress.stage;
  return progress.stage === 'askOlder' && progress.versions !== undefined ? 'askOlder' : null;
}

export interface InstallChoice {
  readonly key: string;
  readonly op: AiInstallOp;
  readonly source: AiInstallSource;
  readonly primary: boolean;
}

/** 状態から出す操作の並び(機能設計 §14.5.7)。同梱の版の操作を勧めるときはそれを主にし、無ければ配布物のファイルの操作を主にする。 */
export function installChoices(status: Pick<AiStatus, 'installed' | 'version' | 'bundledVersion'> | null, hasPrevious: boolean): InstallChoice[] {
  const installed = status?.installed === true;
  const offer = bundledOffer(installed, status?.version ?? null, status?.bundledVersion ?? null);
  const out: InstallChoice[] = [];
  if (offer !== null) out.push({ key: offer === 'install' ? 'installBundled' : 'updateBundled', op: offer, source: 'bundled', primary: true });
  out.push(installed ? { key: 'updateFile', op: 'update', source: 'file', primary: offer === null } : { key: 'installFile', op: 'install', source: 'file', primary: offer === null });
  if (installed) {
    if (hasPrevious) out.push({ key: 'rollback', op: 'rollback', source: 'file', primary: false });
    out.push({ key: 'remove', op: 'remove', source: 'file', primary: false });
  }
  return out;
}

@Component({
  selector: 'sv-inference-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (ai.dialogOpen()) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal wide" role="dialog" aria-modal="true" data-testid="inference-dialog">
        <h2 class="modal-title">{{ i18n.t('aiLabel.install.title') }}</h2>
        <div class="body">
          <div data-testid="inference-state">{{ stateText() }}</div>
          <div class="muted" data-testid="inference-recommended">{{ i18n.t('aiLabel.install.recommended') }}</div>
          <div class="muted" data-testid="inference-bundled">{{ bundledText() }}</div>
          <div><a href="" class="guide" data-testid="inference-guide" (click)="openGuide($event)">{{ i18n.t('aiLabel.install.guide') }}</a></div>
          @for (n of ai.status()?.notices ?? []; track n) {
            <div class="muted" data-testid="inference-notice">{{ i18n.t('aiLabel.notice.' + n) }}</div>
          }
          @if (ai.status()?.gpu; as g) {
            <div class="muted" data-testid="inference-gpu">{{ i18n.t('aiLabel.install.gpu', { name: g.name, total: g.totalMiB, free: g.freeMiB }) }}</div>
          }
          @if (busy()) {
            @if (ai.installProgress(); as p) {
              <div class="progress" data-testid="inference-progress">
                {{ i18n.t('aiLabel.install.running', { stage: i18n.t('aiLabel.install.stage.' + p.stage), done: p.done, total: p.total }) }}
                <span class="muted" data-testid="inference-elapsed">{{ i18n.t('aiLabel.install.elapsed', { time: elapsed() }) }}</span>
                <button type="button" class="btn btn-sm" data-testid="inference-log-open" (click)="ai.openInstallLog()">{{ i18n.t('aiLabel.install.openLog') }}</button>
              </div>
              @if (detailText(); as d) {
                <div class="muted detail" data-testid="inference-progress-detail">{{ d }}</div>
              }
            }
          }
          @if (ai.installProgress()?.checks; as checks) {
            <div class="sub">{{ i18n.t('aiLabel.install.checks') }}</div>
            <ul class="checks" data-testid="inference-checks">
              @for (c of checks; track c.item) {
                <li data-testid="inference-check-row" [attr.data-ok]="c.ok" [class.bad]="!c.ok">
                  {{ c.ok ? '✓' : '✗' }} {{ checkName(c.item) }}
                  @if (c.reason; as r) {
                    — {{ i18n.t('aiLabel.reason.' + r) }}
                  }
                </li>
              }
            </ul>
          }
          @if (askWsl()) {
            <div class="notice-box" data-testid="inference-ask-wsl">
              {{ i18n.t('aiLabel.install.askWsl', { reason: failureText() }) }}
              <div class="btn-row left">
                <button type="button" class="btn btn-primary" data-testid="inference-continue-wsl" (click)="ai.install('continueWsl')">{{ i18n.t('aiLabel.install.op.continueWsl') }}</button>
                <button type="button" class="btn" data-testid="inference-stop-wsl" (click)="ai.cancelInstall()">{{ i18n.t('aiLabel.install.op.stop') }}</button>
              </div>
            </div>
          }
          @if (askCpu()) {
            <div class="notice-box" data-testid="inference-ask-cpu">
              {{ i18n.t('aiLabel.install.askCpu') }}
              <div class="btn-row left">
                <button type="button" class="btn btn-primary" data-testid="inference-continue-cpu" (click)="ai.install('continueCpu')">{{ i18n.t('aiLabel.install.op.continueCpu') }}</button>
                <button type="button" class="btn" data-testid="inference-stop-cpu" (click)="ai.cancelInstall()">{{ i18n.t('aiLabel.install.op.stop') }}</button>
              </div>
            </div>
          }
          @if (askOlder(); as v) {
            <div class="notice-box" data-testid="inference-ask-older">
              {{ i18n.t('aiLabel.install.askOlder', { picked: v.picked, bundled: v.bundled }) }}
              <div class="btn-row left">
                <button type="button" class="btn" data-testid="inference-continue-older" (click)="ai.install('continueOlder')">{{ i18n.t('aiLabel.install.op.continueOlder') }}</button>
                <button type="button" class="btn btn-primary" data-testid="inference-stop-older" (click)="ai.cancelInstall()">{{ i18n.t('aiLabel.install.op.stop') }}</button>
              </div>
            </div>
          }
          @if (consentModels(); as models) {
            <div class="sub">{{ i18n.t('aiLabel.install.models') }}</div>
            <table class="models" data-testid="inference-models">
              <thead>
                <tr>
                  <th>{{ i18n.t('aiLabel.install.modelId') }}</th>
                  <th>{{ i18n.t('aiLabel.install.license') }}</th>
                  <th>{{ i18n.t('aiLabel.install.consent') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (m of models; track m.id) {
                  <tr data-testid="inference-model-row" [attr.data-model-id]="m.id">
                    <td>{{ m.id }} <span class="muted">{{ i18n.t('aiLabel.install.size', { size: size(m) }) }}</span></td>
                    <td>{{ m.licenseName }}<div class="url" data-testid="inference-license-url">{{ m.licenseUrl }}</div></td>
                    <td>
                      <label class="check">
                        <input type="checkbox" data-testid="inference-consent" [checked]="agreed().has(m.id)" (change)="setAgreed(m.id, $any($event.target).checked)" />
                        {{ i18n.t('aiLabel.install.consent') }}
                      </label>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (hasGated()) {
              <p class="muted">{{ i18n.t('aiLabel.install.gatedNote') }}</p>
            }
          }
          <div class="field">
            <span class="name">{{ i18n.t('aiLabel.install.token') }}</span>
            @if (ai.status()?.tokenSaved) {
              <span data-testid="inference-token-saved">{{ i18n.t('aiLabel.install.tokenSaved') }}</span>
              <button type="button" class="btn btn-sm" data-testid="inference-token-clear" (click)="ai.clearToken()">{{ i18n.t('aiLabel.install.tokenClear') }}</button>
            } @else {
              <input type="password" class="text" autocomplete="off" data-testid="inference-token-input" [maxLength]="tokenMax" [value]="token()" (input)="token.set($any($event.target).value)" />
              <button type="button" class="btn btn-sm" data-testid="inference-token-save" [disabled]="!isTokenText(token())" (click)="saveToken()">{{ i18n.t('aiLabel.install.tokenSave') }}</button>
            }
          </div>
          @if (token() !== '' && !isTokenText(token())) {
            <div class="error" data-testid="inference-token-invalid">{{ i18n.t('aiLabel.install.tokenInvalid') }}</div>
          }
          @if (errorText(); as e) {
            <div class="error" data-testid="inference-error">{{ e }}</div>
            @if (!busy()) {
              <button type="button" class="btn btn-sm" data-testid="inference-log-open" (click)="ai.openInstallLog()">{{ i18n.t('aiLabel.install.openLog') }}</button>
            }
          }
        </div>
        <div class="btn-row">
          @if (busy()) {
            <button type="button" class="btn" data-testid="inference-cancel" (click)="ai.cancelInstall()">{{ i18n.t('aiLabel.install.op.cancel') }}</button>
            @if (consentModels() !== null) {
              <button type="button" class="btn btn-primary" data-testid="inference-agree" [disabled]="agreed().size === 0" (click)="agree()">{{ i18n.t('aiLabel.install.agree') }}</button>
            }
          } @else {
            @for (c of choices(); track c.key) {
              <button
                type="button"
                class="btn"
                [class.btn-primary]="c.primary"
                [class.btn-danger]="c.op === 'remove'"
                [attr.data-testid]="'inference-op-' + c.key"
                (click)="ai.install(c.op, c.source)"
              >
                {{ i18n.t('aiLabel.install.op.' + c.key, { version: ai.status()?.bundledVersion ?? '' }) }}
              </button>
            }
          }
          <button type="button" class="btn" data-testid="inference-close" (click)="close()">{{ i18n.t('aiLabel.install.close') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .wide { width: min(720px, calc(100vw - 32px)); }
    .body { font-size: 12px; max-height: 60vh; overflow-y: auto; }
    .muted { color: var(--muted); }
    .sub { margin: 10px 0 4px; font-weight: 600; }
    .checks { list-style: none; margin: 0; padding: 0; }
    .checks .bad { color: var(--state-danger-text); }
    .models { width: 100%; border-collapse: collapse; }
    .models th, .models td { padding: 4px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
    .url { color: var(--muted); overflow-wrap: anywhere; user-select: text; }
    .check { display: inline-flex; align-items: center; gap: 4px; }
    .field { display: flex; align-items: center; gap: 6px; margin-top: 10px; }
    .name { flex: none; width: 150px; color: var(--muted); }
    .text { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .error { margin-top: 6px; color: var(--state-danger-text); }
    .progress { margin: 6px 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .detail { margin: -2px 0 6px; overflow-wrap: anywhere; }
    .btn-row.left { justify-content: flex-start; margin-top: 6px; }
    .guide { color: var(--accent, inherit); }
  `,
})
export class InferenceDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly ai = inject(AiStatusService);
  protected readonly tokenMax = AI_LIMITS.tokenMax;
  protected readonly isTokenText = isTokenText;
  protected readonly token = signal('');
  protected readonly agreed = signal<ReadonlySet<string>>(new Set());
  /** 進行中の導入がある。 */
  protected readonly busy = computed(() => this.ai.status()?.job != null);
  /** 経過の表示のための時計(1 秒ごと。詳細設計 §15.5.8)。 */
  protected readonly clock = signal(Date.now());
  /** 今の段の経過(mm:ss)。 */
  protected readonly elapsed = computed(() => formatElapsed(this.clock() - (this.ai.stageSince() ?? this.clock())));
  /** 段の中の細かい進みの文(無ければ null)。 */
  protected readonly detailText = computed(() => {
    const d = this.ai.installProgress()?.detail;
    if (d === undefined) return null;
    const m = detailMessage(d);
    return this.i18n.t(m.key, m.params);
  });

  constructor() {
    const timer = setInterval(() => this.clock.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  protected readonly choices = computed(() => {
    const s = this.ai.status();
    return installChoices(s, s?.installed === true && s.version !== null);
  });
  protected readonly bundledText = computed(() => {
    const v = this.ai.status()?.bundledVersion ?? null;
    return v === null ? this.i18n.t('aiLabel.install.noBundled') : this.i18n.t('aiLabel.install.bundled', { version: v });
  });
  /** 古さの問い(askOlder)の版。待っていなければ null。 */
  private readonly ask = computed(() => askStage(this.ai.installProgress(), this.busy()));
  protected readonly askOlder = computed(() => (this.ask() === 'askOlder' ? (this.ai.installProgress()?.versions ?? null) : null));
  protected readonly askWsl = computed(() => this.ask() === 'askWsl');
  /** CPU のみの形の申し出(askCpu)を待っている(詳細設計 §17.7.12)。 */
  protected readonly askCpu = computed(() => this.ask() === 'askCpu');
  /** 同意を求めるモデル(同意の段のときだけ)。 */
  protected readonly consentModels = computed<readonly AiConsentModel[] | null>(() => {
    const p = this.ai.installProgress();
    if (p === null || !this.busy() || (p.stage !== 'consent' && p.stage !== 'selectModels')) return null;
    return p.models ?? null;
  });
  protected readonly hasGated = computed(() => (this.consentModels() ?? []).some((m) => m.gated));
  protected readonly stateText = computed(() => {
    const s = this.ai.status();
    if (s === null || !s.installed) return this.i18n.t('aiLabel.install.state', { state: this.i18n.t('aiLabel.install.notInstalled') });
    const parts = [s.form === null ? null : this.i18n.t(`aiLabel.form.${s.form}`), s.version === null ? null : this.i18n.t('aiLabel.install.version', { version: s.version }), s.tier === null ? null : this.i18n.t('aiLabel.statusTier', { tier: s.tier }), this.i18n.t(`aiLabel.process.${s.process.state}`)];
    return this.i18n.t('aiLabel.install.state', { state: parts.filter((p) => p !== null).join('・') });
  });
  protected readonly failureText = computed(() => {
    const f = this.ai.installProgress()?.failure;
    return f === undefined ? '' : this.i18n.t(`aiLabel.reason.${f}`);
  });
  protected readonly errorText = computed(() => {
    const e = this.ai.actionError();
    const f = this.ai.installProgress()?.failure;
    if (e !== null) return this.i18n.t('aiLabel.install.failed', { reason: e.reason !== undefined && e.kind === 'inference' ? this.i18n.t(`aiLabel.reason.${e.reason}`) : this.i18n.t(`errors.${e.kind}`) });
    if (f !== undefined && !this.askWsl() && !this.askCpu()) return this.i18n.t('aiLabel.install.failed', { reason: this.i18n.t(`aiLabel.reason.${f}`) });
    return null;
  });

  protected checkName(item: string): string {
    const key = `aiLabel.install.check.${item}`;
    const text = this.i18n.t(key);
    return text === key ? item : text;
  }

  protected size = (m: AiConsentModel): string => (m.sizeBytes / 1024 ** 3).toFixed(1);

  protected setAgreed(id: string, on: boolean): void {
    const next = new Set(this.agreed());
    if (on) next.add(id);
    else next.delete(id);
    this.agreed.set(next);
  }

  protected agree(): void {
    void this.ai.consent([...this.agreed()], true);
    this.agreed.set(new Set());
  }

  protected async saveToken(): Promise<void> {
    const value = this.token();
    if (!isTokenText(value)) return;
    const failed = await this.ai.setToken(value);
    if (failed === null) this.token.set('');
  }

  protected openGuide(event: Event): void {
    event.preventDefault();
    void this.ai.openGuide();
  }

  protected close(): void {
    if (!this.ai.dialogOpen()) return;
    this.token.set('');
    this.ai.closeDialog();
  }
}
