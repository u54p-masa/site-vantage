// 変換の札(詳細設計 §67.8.1、機能設計 §67.8)。STEP・IGES・BREP を OcctConvertSwitch で変換しているあいだ、3D 表示の上端の中央
// (<sv-load-badge>・<sv-busy-card> と同じ場所)にモデルの名前・方式・経過の秒と「中止」を出し、終わったら方式と時間を 5 秒出す。
// 状態の持ち主は CadStatusService.badge で、経過の秒は running のあいだだけ 1 秒ごとの時計で startedAt からの差を出す。
// 札は「中止」のボタンだけ押下を受ける。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { CadStatusService } from '../../services/cad-status.service.ts';
import { I18nService } from '../../services/i18n.service.ts';

@Component({
  selector: 'sv-cad-convert-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cad.badge(); as b) {
      <div class="card" data-testid="cad-convert-badge" [attr.data-phase]="b.phase" [attr.data-method]="b.phase === 'done' ? b.method : null">
        @if (b.phase === 'running') {
          <div class="head">{{ i18n.t('cadConvert.badge.running', { engine: i18n.t('cadConvert.engine.' + b.engine) }) }}</div>
          <div class="row">
            <span class="text">{{ b.label }}</span>
            <span class="text">{{ i18n.t('cadConvert.badge.elapsed', { seconds: elapsed() }) }}</span>
            <button type="button" class="btn btn-sm" data-testid="cad-convert-badge-cancel" (click)="cad.badgeCancel()">{{ i18n.t('cadConvert.badge.cancel') }}</button>
          </div>
        } @else {
          <div class="head">{{ i18n.t('cadConvert.badge.done', { method: i18n.t('cadConvert.method.' + b.method), time: seconds(b.ms) }) }}</div>
          <div class="text">{{ b.label }}</div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .card { min-width: 240px; max-width: 420px; padding: 8px 12px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 4px 16px var(--shadow); pointer-events: none; }
    .head { font-weight: 600; margin-bottom: 4px; }
    .row { display: flex; align-items: center; gap: 8px; }
    .text { overflow: hidden; color: var(--muted); white-space: nowrap; text-overflow: ellipsis; }
    .row .text:first-child { flex: 1; min-width: 0; }
    .btn { pointer-events: auto; }
  `,
})
export class CadConvertBadge {
  protected readonly i18n = inject(I18nService);
  protected readonly cad = inject(CadStatusService);
  readonly #now = signal(Date.now());
  /** running の経過の秒(サービスに秒を持たない)。 */
  protected readonly elapsed = computed(() => {
    const b = this.cad.badge();
    return b?.phase === 'running' ? Math.max(0, Math.floor((this.#now() - b.startedAt) / 1000)) : 0;
  });

  constructor() {
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = (): void => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    effect(() => {
      const running = this.cad.badge()?.phase === 'running';
      if (!running) return stop();
      this.#now.set(Date.now());
      timer ??= setInterval(() => this.#now.set(Date.now()), 1000);
    });
    inject(DestroyRef).onDestroy(stop);
  }

  /** 時間の表示(秒・小数 1 桁)。 */
  protected seconds(ms: number): string {
    return (ms / 1000).toFixed(1);
  }
}
