// 確認のダイアログ(機能設計 §2.8・§12.4・§13.15)。_base.scss の .modal で出し、Escape と枠の外の押下でキャンセルする。
// 出すものは先に当たったもの: 未保存の確認(UnsavedGuardService)→ 3D モデルの確認(ConfirmRequests)→ インスタンスの削除 → 計測の削除。
// 3D モデルの確認は「入力がカテゴリ名と一致するまで押せない」形を持つ(アイテムを含むカテゴリの削除)。
import { ChangeDetectionStrategy, Component, Injectable, computed, inject, signal } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { MeasureService } from '../services/measure.service.ts';
import { UnsavedGuardService } from '../services/unsaved-guard.service.ts';

/** 3D モデルの確認(機能設計 §13.15.1)。文言は訳した後の文字列で渡す。 */
export interface ConfirmRequest {
  readonly title: string;
  readonly body: string;
  /** 本文の下に並べる行(件数・先頭 5 件のタイトル・警告)。 */
  readonly lines?: readonly string[];
  readonly confirmLabel: string;
  /** 入力がこの文字列と一致するまで確定を押せない。 */
  readonly match?: string;
  readonly matchLabel?: string;
  /** 見た目。'framed' は mmview2 のまとめての削除の確認(見出し・本文・フッタを線で区切り、確定は赤の文字と枠だけ。背景の押下と Escape で閉じない。詳細設計 §62.10.1)。 */
  readonly layout?: 'default' | 'framed';
}

/** 3D モデルの確認の受け口。ask は確定で真、キャンセルで偽。前の確認が残っていればキャンセルとして閉じる。 */
@Injectable({ providedIn: 'root' })
export class ConfirmRequests {
  readonly current = signal<ConfirmRequest | null>(null);
  #resolve: ((ok: boolean) => void) | null = null;

  ask(request: ConfirmRequest): Promise<boolean> {
    this.#resolve?.(false);
    this.current.set(request);
    return new Promise((resolve) => {
      this.#resolve = resolve;
    });
  }

  answer(ok: boolean): void {
    const resolve = this.#resolve;
    this.#resolve = null;
    this.current.set(null);
    resolve?.(ok);
  }
}

@Component({
  selector: 'sv-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (unsaved(); as u) {
      <div class="modal-backdrop" (pointerdown)="guard.answer(false)"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
        <h2 class="modal-title">{{ i18n.t('model3d.confirm.unsavedTitle') }}</h2>
        <p class="body" data-testid="dialog-body">{{ i18n.t('model3d.confirm.unsavedBody', { count: u.count }) }}</p>
        @if (u.busy) {
          <p class="body warn">{{ i18n.t('model3d.confirm.unsavedBusy') }}</p>
        }
        <div class="btn-row">
          <button type="button" class="btn" data-testid="dialog-cancel" (click)="guard.answer(false)">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-danger" data-testid="dialog-confirm" (click)="guard.answer(true)">{{ i18n.t('model3d.confirm.unsavedConfirm') }}</button>
        </div>
      </div>
    } @else if (requests.current(); as r) {
      @if (r.layout === 'framed') {
        <!-- まとめての削除の確認(mmview2 の lib ConfirmDialog の見た目。背景の押下と Escape では閉じない) -->
        <div class="modal-backdrop"></div>
        <div class="modal framed" role="dialog" aria-modal="true" data-testid="dialog">
          <div class="framed-head"><h2 class="modal-title">{{ r.title }}</h2></div>
          <div class="framed-body">
            <p class="body" data-testid="dialog-body">{{ r.body }}</p>
            @for (line of r.lines ?? []; track $index) {
              <p class="body line">{{ line }}</p>
            }
          </div>
          <div class="btn-row framed-foot">
            <button type="button" class="btn" data-testid="dialog-cancel" (click)="requests.answer(false)">{{ i18n.t('dialog.cancel') }}</button>
            <button type="button" class="btn btn-danger-outline" data-testid="dialog-confirm" (click)="confirmRequest()">{{ r.confirmLabel }}</button>
          </div>
        </div>
      } @else {
        <div class="modal-backdrop" (pointerdown)="close()"></div>
        <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
          <h2 class="modal-title">{{ r.title }}</h2>
          <p class="body" data-testid="dialog-body">{{ r.body }}</p>
          @for (line of r.lines ?? []; track $index) {
            <p class="body line">{{ line }}</p>
          }
          @if (r.match !== undefined) {
            <label class="match">
              <span>{{ r.matchLabel }}</span>
              <input type="text" data-testid="dialog-match" [value]="typed()" (input)="typed.set($any($event.target).value)" />
            </label>
          }
          <div class="btn-row">
            <button type="button" class="btn" data-testid="dialog-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
            <button type="button" class="btn btn-danger" data-testid="dialog-confirm" [disabled]="r.match !== undefined && typed() !== r.match" (click)="confirmRequest()">{{ r.confirmLabel }}</button>
          </div>
        </div>
      }
    } @else if (target(); as t) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
        @if (t.kind === 'bundle') {
          <!-- bundle の行は一覧から外すだけ(詳細設計 §72.7.1) -->
          <h2 class="modal-title">{{ i18n.t('bundle.removeTitle', { name: t.name }) }}</h2>
          <p class="body">{{ i18n.t('bundle.removeBody') }}</p>
        } @else {
          <h2 class="modal-title">{{ i18n.t('dialog.removeTitle') }}</h2>
          <p class="body">{{ i18n.t('dialog.removeBody', { name: t.name }) }}</p>
          <p class="body">{{ i18n.t('dialog.removeModel3dNote') }}</p>
        }
        <div class="btn-row">
          <button type="button" class="btn" data-testid="dialog-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-danger" data-testid="dialog-remove" (click)="remove(t.id)">{{ i18n.t(t.kind === 'bundle' ? 'bundle.remove' : 'dialog.remove') }}</button>
        </div>
      </div>
    } @else if (measureTarget(); as m) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
        <h2 class="modal-title">{{ i18n.t('dialog.removeMeasureTitle') }}</h2>
        <p class="body">{{ i18n.t('dialog.removeMeasureBody', { name: m.name }) }}</p>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="dialog-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-danger" data-testid="dialog-remove" (click)="removeMeasure()">{{ i18n.t('dialog.remove') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .body { margin: 0 0 6px; font-size: 13px; }
    .line { color: var(--muted); }
    .warn { color: var(--state-warning-text); }
    .match { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; font-size: 12px; }
    /* 'framed'(mmview2 lib ConfirmDialog の .confirm-modal・.confirm-head・.confirm-body・.confirm-foot・.confirm-run.danger の値) */
    .modal.framed { width: min(36rem, calc(100vw - 3rem)); max-width: 100%; max-height: 85vh; padding: 0; display: flex; flex-direction: column; overflow: hidden; }
    .framed-head { flex: none; padding: 14px 16px; border-bottom: 1px solid var(--border); }
    .framed-head .modal-title { margin: 0; }
    .framed-body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; background: var(--surface); }
    .framed-body .body:last-child { margin-bottom: 0; }
    .framed-foot { flex: none; margin-top: 0; padding: 12px 16px; border-top: 1px solid var(--border); }
    .btn-danger-outline { color: var(--state-danger-text); background: var(--panel-bg); border-color: var(--state-danger); }
    .btn.btn-danger-outline:hover:not([aria-disabled='true']) { background: var(--panel-bg); border-color: var(--state-danger); }
    .match input { padding: 4px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
  `,
})
export class ConfirmDialog {
  protected readonly i18n = inject(I18nService);
  readonly #instances = inject(InstanceService);
  readonly #measure = inject(MeasureService);
  protected readonly measureTarget = this.#measure.confirm;
  protected readonly guard = inject(UnsavedGuardService);
  protected readonly requests = inject(ConfirmRequests);
  protected readonly typed = signal('');
  protected readonly unsaved = computed(() => this.guard.request());
  protected readonly target = computed(() => {
    const d = this.#instances.dialog();
    return d?.type === 'remove' ? d.instance : null;
  });

  /** 背景の押下と Escape。'framed' の確認はこれで閉じない(詳細設計 §62.10.1)。 */
  protected close(): void {
    if (this.unsaved() !== null) this.guard.answer(false);
    else if (this.requests.current()?.layout === 'framed') return;
    else if (this.requests.current() !== null) this.requests.answer(false);
    else if (this.target() !== null) this.#instances.dialog.set(null);
    else if (this.measureTarget() !== null) this.#measure.cancelRemove();
    this.typed.set('');
  }

  protected confirmRequest(): void {
    this.typed.set('');
    this.requests.answer(true);
  }

  protected removeMeasure(): void {
    void this.#measure.confirmRemove();
  }

  protected async remove(id: string): Promise<void> {
    await this.#instances.remove(id);
    this.#instances.dialog.set(null);
  }
}
