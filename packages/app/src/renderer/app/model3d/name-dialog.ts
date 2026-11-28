// 名前を受けるダイアログ(機能設計 §13.13・§13.15.1。カテゴリの追加と名前の変更)。
// 前後の空白を除き、空なら何もせずに閉じる。既存の名前と同じなら入力欄の下に理由を出して閉じない(REQ-123)。
// 確定は呼び手の run が行い、失敗の文言を返したら閉じずに出す。
import { ChangeDetectionStrategy, Component, inject, input, output, signal, type OnInit } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';

@Component({
  selector: 'sv-name-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="modal-backdrop" (pointerdown)="closed.emit()"></div>
    <div class="modal" role="dialog" aria-modal="true" data-testid="name-dialog">
      <h2 class="modal-title">{{ title() }}</h2>
      <label class="field">
        <span>{{ label() }}</span>
        <input type="text" data-testid="name-dialog-input" [value]="value()" (input)="value.set($any($event.target).value); error.set(null)" (keydown.enter)="submit()" />
      </label>
      @if (error(); as e) {
        <p class="error" data-testid="name-dialog-error">{{ e }}</p>
      }
      <div class="btn-row">
        <button type="button" class="btn" (click)="closed.emit()">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn btn-primary" data-testid="name-dialog-ok" [disabled]="running()" (click)="submit()">{{ confirmLabel() }}</button>
      </div>
    </div>
  `,
  styles: `
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    .field input { padding: 4px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .error { margin: 4px 0 0; font-size: 12px; color: var(--state-danger-text); }
  `,
})
export class NameDialog implements OnInit {
  protected readonly i18n = inject(I18nService);
  readonly title = input.required<string>();
  readonly label = input.required<string>();
  readonly confirmLabel = input.required<string>();
  readonly initial = input('');
  /** 既にある名前(同じ名前を拒む。最初の値は除く)。 */
  readonly existing = input<readonly string[]>([]);
  /** 確定。失敗の文言を返せば閉じない。 */
  readonly run = input.required<(name: string) => Promise<string | null>>();
  readonly closed = output();
  protected readonly value = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly running = signal(false);

  ngOnInit(): void {
    this.value.set(this.initial());
  }

  protected async submit(): Promise<void> {
    const name = this.value().trim();
    if (name === '' || name === this.initial()) {
      this.closed.emit();
      return;
    }
    if (this.existing().includes(name)) {
      this.error.set(this.i18n.t('model3d.library.nameExists'));
      return;
    }
    this.running.set(true);
    const failure = await this.run()(name);
    this.running.set(false);
    if (failure === null) this.closed.emit();
    else this.error.set(failure);
  }
}
