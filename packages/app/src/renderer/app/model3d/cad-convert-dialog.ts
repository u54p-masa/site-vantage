// 設定の「CAD 変換の部品」のダイアログ(詳細設計 §67.8.3、機能設計 §67.5)。inference-dialog.ts と同じ型(_base.scss の .modal、
// Escape と枠の外の押下で閉じる)。値の正は main(cad:changed・cad:install-progress)で、ここは写しを出して操作を送るだけ。
// 導入は配布物のファイルの選択を持たず、アプリが持つ lock と sv_cad の版で決まる。前の版へ戻す操作は持たない。
// ジョブが動いている間は閉じても続き、開き直すと進みを出す。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CAD_INSTALL_STAGES, type CadInstallOp } from '../../../shared/cad-api.ts';
import { CadStatusService } from '../../services/cad-status.service.ts';
import { I18nService } from '../../services/i18n.service.ts';

@Component({
  selector: 'sv-cad-convert-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (cad.dialogOpen()) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal wide" role="dialog" aria-modal="true" data-testid="cad-convert-dialog">
        <h2 class="modal-title">{{ i18n.t('cadConvert.title') }}</h2>
        <div class="body">
          <p class="muted">{{ i18n.t('cadConvert.description') }}</p>
          <div data-testid="cad-convert-status">{{ stateText() }}</div>
          @if (updateText(); as u) {
            <div class="warn">{{ u }}</div>
          }
          @if (busy()) {
            @if (cad.installProgress(); as p) {
              <div class="progress" data-testid="cad-convert-progress">
                {{ i18n.t('cadConvert.running', { index: stageIndex(p.stage), count: stageCount, stage: i18n.t('cadConvert.stage.' + p.stage) }) }}
                <div class="bar"><div class="fill" [style.width.%]="p.total === 0 ? 0 : (p.done / p.total) * 100"></div></div>
              </div>
            }
          }
          @if (cad.installProgress()?.checks; as checks) {
            <div class="sub">{{ i18n.t('cadConvert.checks') }}</div>
            <ul class="checks" data-testid="cad-convert-checks">
              @for (c of checks; track c.item) {
                <li [attr.data-ok]="c.ok" [class.bad]="!c.ok">
                  {{ c.ok ? '✓' : '✗' }} {{ i18n.t('cadConvert.check.' + c.item) }}
                  @if (c.reason; as r) {
                    — {{ i18n.t('cadConvert.reason.' + r) }}
                  }
                </li>
              }
            </ul>
          }
          <div class="sub">{{ i18n.t('cadConvert.versionHeading') }}</div>
          <div class="muted">{{ i18n.t('cadConvert.versionInfo', { version: cad.status()?.bundledVersion ?? '—' }) }}</div>
          <div class="sub">{{ i18n.t('cadConvert.lastHeading') }}</div>
          <div data-testid="cad-convert-last">{{ lastText() }}</div>
          @if (failureText(); as f) {
            <div class="error" data-testid="cad-convert-failure">{{ f }}</div>
          }
          @if (confirming()) {
            <div class="notice-box" data-testid="cad-convert-remove-confirm">
              {{ i18n.t('cadConvert.removeConfirm') }}
              <div class="btn-row left">
                <button type="button" class="btn btn-danger" data-testid="cad-convert-remove-yes" (click)="remove()">{{ i18n.t('cadConvert.removeYes') }}</button>
                <button type="button" class="btn" data-testid="cad-convert-remove-no" (click)="confirming.set(false)">{{ i18n.t('cadConvert.removeNo') }}</button>
              </div>
            </div>
          }
        </div>
        <div class="btn-row">
          @if (busy()) {
            @if (cad.status()?.job?.op !== 'remove') {
              <button type="button" class="btn" data-testid="cad-convert-cancel" (click)="cad.cancelInstall()">{{ i18n.t('cadConvert.op.cancel') }}</button>
            }
          } @else if (recordBroken()) {
            <button type="button" class="btn btn-danger" data-testid="cad-convert-remove" (click)="confirming.set(true)">{{ i18n.t('cadConvert.op.remove') }}</button>
            <button type="button" class="btn btn-primary" data-testid="cad-convert-install" (click)="run('install')">{{ i18n.t('cadConvert.op.reinstall') }}</button>
          } @else if (installed()) {
            <button type="button" class="btn btn-danger" data-testid="cad-convert-remove" (click)="confirming.set(true)">{{ i18n.t('cadConvert.op.remove') }}</button>
            <button type="button" class="btn" [class.btn-primary]="updatePrimary()" data-testid="cad-convert-update" (click)="run('update')">{{ i18n.t('cadConvert.op.update', { version: cad.status()?.bundledVersion ?? '' }) }}</button>
          } @else {
            <button type="button" class="btn btn-primary" data-testid="cad-convert-install" (click)="run('install')">{{ i18n.t('cadConvert.op.install') }}</button>
          }
          <button type="button" class="btn" data-testid="cad-convert-close" (click)="close()">{{ i18n.t('cadConvert.close') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .wide { width: min(560px, calc(100vw - 32px)); }
    .body { font-size: 12px; max-height: 60vh; overflow-y: auto; }
    .muted { color: var(--muted); }
    .warn { margin-top: 4px; color: var(--state-warning-text); }
    .sub { margin: 10px 0 4px; font-weight: 600; }
    .checks { list-style: none; margin: 0; padding: 0; }
    .checks .bad { color: var(--state-danger-text); }
    .error { margin-top: 6px; color: var(--state-danger-text); }
    .progress { margin: 6px 0; }
    .bar { height: 6px; margin-top: 4px; background: var(--surface); border-radius: 3px; overflow: hidden; }
    .fill { height: 100%; background: var(--accent); }
    .btn-row.left { justify-content: flex-start; margin-top: 6px; }
  `,
})
export class CadConvertDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly cad = inject(CadStatusService);
  protected readonly stageCount = CAD_INSTALL_STAGES.length;
  /** 取り除きの確かめを出しているか。 */
  protected readonly confirming = signal(false);
  protected readonly busy = computed(() => this.cad.status()?.job != null);
  protected readonly installed = computed(() => this.cad.status()?.installed === true);
  protected readonly recordBroken = computed(() => this.cad.status()?.broken === 'recordBroken');
  /** 更新を主のボタンにする(版が合わない・環境が壊れている)。 */
  protected readonly updatePrimary = computed(() => {
    const s = this.cad.status();
    return s !== null && (s.updateOffered || s.broken === 'envBroken');
  });
  protected readonly stateText = computed(() => {
    const s = this.cad.status();
    if (s === null || (!s.installed && s.broken === null)) return this.i18n.t('cadConvert.state.notInstalled');
    if (s.broken !== null) return this.i18n.t('cadConvert.state.broken', { reason: this.i18n.t('cadConvert.reason.' + s.broken) });
    return this.i18n.t('cadConvert.state.installed', { version: s.version ?? '', size: s.diskBytes === null ? '—' : (s.diskBytes / (1024 * 1024)).toFixed(0) });
  });
  protected readonly updateText = computed(() => {
    const s = this.cad.status();
    return s !== null && s.installed && s.updateOffered ? this.i18n.t('cadConvert.state.update', { version: s.bundledVersion ?? '—' }) : null;
  });
  protected readonly lastText = computed(() => {
    const l = this.cad.lastConvert();
    if (l === null) return this.i18n.t('cadConvert.lastNone');
    const line = this.i18n.t('cadConvert.lastLine', { label: l.label, method: this.i18n.t('cadConvert.method.' + l.method), time: (l.ms / 1000).toFixed(1) });
    return l.fallback === null ? line : `${line} ${this.i18n.t('cadConvert.lastFallback', { reason: this.reasonText(l.fallback) })}`;
  });
  protected readonly failureText = computed(() => {
    const e = this.cad.actionError();
    const f = this.cad.installProgress()?.failure;
    // 中止(理由 cancelled)は失敗として出さない(推論の部品のダイアログと同じ扱い)。
    if (e?.reason === 'cancelled' || f === 'cancelled') return null;
    if (e !== null) return this.i18n.t('cadConvert.failed', { reason: e.reason !== undefined && e.kind === 'cad' ? this.reasonText(e.reason) : this.i18n.t(`errors.${e.kind}`) });
    if (f !== undefined && !this.busy()) return this.i18n.t('cadConvert.failed', { reason: this.reasonText(f) });
    return null;
  });

  protected stageIndex(stage: string): number {
    return CAD_INSTALL_STAGES.indexOf(stage as (typeof CAD_INSTALL_STAGES)[number]) + 1;
  }

  /** 理由のコードの文言(辞書に無いコードはそのまま)。 */
  protected reasonText(reason: string): string {
    const key = `cadConvert.reason.${reason}`;
    const text = this.i18n.t(key);
    return text === key ? reason : text;
  }

  protected run(op: CadInstallOp): void {
    this.confirming.set(false);
    void this.cad.install(op);
  }

  protected remove(): void {
    this.run('remove');
  }

  protected close(): void {
    if (!this.cad.dialogOpen()) return;
    this.confirming.set(false);
    this.cad.closeDialog();
  }
}
