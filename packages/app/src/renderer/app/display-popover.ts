// 上部の帯の「⋯」から開く表示設定のフローティングのパネル(機能設計 §20.2・§47.2・§58.14、詳細設計 §58.16)。
// 中身は表示設定のパネル(display-panel.ts)で、値(表示設定とドールハウス表示・重なりの整理の行)は入力で受け、変更は出力で返す(プライマリは AppSettings、副ペインはそのペインの display へ呼び手が写す)。
// 外のクリック(「⋯」のボタン [data-display-toggle] を除く)と Escape で closed を出す(閉じるのは呼び手)。
import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import type { PaneDisplay, PaneDisplayPatch } from '../../shared/pane-display.ts';
import { I18nService } from '../services/i18n.service.ts';
import type { OverlapRow } from '../services/cloud-overlap.service.ts';
import { DisplayPanel, type DollhouseRow } from './display-panel.ts';

@Component({
  selector: 'sv-display-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DisplayPanel],
  host: { '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="popover" role="dialog" [attr.data-testid]="prefix() + 'view-display-panel'" [attr.aria-label]="i18n.t('view.displayMenu')">
      <sv-display-panel [display]="display()" [dollhouse]="dollhouse()" (displayChange)="displayChange.emit($event)" (dollhouseChange)="dollhouseChange.emit($event)" [overlap]="overlap()" (overlapChange)="overlapChange.emit($event)" />
    </div>
  `,
  styles: `
    :host { position: absolute; top: 34px; left: 0; z-index: var(--z-menu); }
    .popover { width: 340px; max-height: 70vh; overflow: auto; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
  `,
})
export class DisplayPopover {
  protected readonly i18n = inject(I18nService);
  readonly #el = inject<ElementRef<HTMLElement>>(ElementRef);
  /** testid の前置き(副ペインは pane-<位置>-)。 */
  readonly prefix = input('');
  readonly display = input.required<PaneDisplay>();
  readonly displayChange = output<PaneDisplayPatch>();
  /** ドールハウス表示の行(プライマリは DollhouseService、副ペインはそのペインの view.dollhouse。null なら出さない)。 */
  readonly dollhouse = input<DollhouseRow | null>(null);
  readonly dollhouseChange = output<boolean>();
  /** 重なりの整理の行(アプリ全体で 1 つ。プライマリも副ペインも CloudOverlapService.row。null なら出さない。詳細設計 §74.5.2)。 */
  readonly overlap = input<OverlapRow | null>(null);
  readonly overlapChange = output<boolean>();
  readonly closed = output<void>();

  protected outside(e: PointerEvent): void {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (this.#el.nativeElement.contains(t) || t.closest('[data-display-toggle]') !== null) return;
    this.closed.emit();
  }
}
