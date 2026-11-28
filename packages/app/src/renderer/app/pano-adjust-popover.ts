// 上部の帯のパノラマの副ボタン(▾)から開く画質調整のフローティングのパネル(詳細設計 §68.9、機能設計 §68.2)。表示設定のポップオーバー(display-popover.ts)と同じ作りで、
// 中身は画質調整のパネル(pano-adjust-panel.ts)。値はアプリ全体で 1 組(PanoAdjustService)なので、プライマリと副ペインのどちらから開いても同じ値を出す。
// 外のクリック(パノラマの副ボタン [data-pano-adjust-toggle] を除く)と Escape で closed を出す(閉じるのは呼び手)。パノラマの表示の canvas の押下(プライマリは Escape も)は
// PanoViewController(プライマリ)・Pane3d(副ペイン)が止めてここへ届かないので、それぞれが呼び手のパネルの開閉を直に閉じる(詳細設計 §68.10)。
import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { PanoAdjustPanel } from './pano-adjust-panel.ts';

@Component({
  selector: 'sv-pano-adjust-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PanoAdjustPanel],
  host: { '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="popover" role="dialog" [attr.data-testid]="prefix() + 'pano-adjust-panel'" [attr.aria-label]="i18n.t('panoAdjust.panelTitle')">
      <sv-pano-adjust-panel [prefix]="prefix()" />
    </div>
  `,
  styles: `
    :host { position: absolute; top: 34px; left: 0; z-index: var(--z-menu); }
    /* 幅は移植元のパネルと同じ 280px(最も長いつまみの見出しが 2 行に収まる幅)。 */
    .popover { width: 280px; max-height: 70vh; overflow: auto; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
  `,
})
export class PanoAdjustPopover {
  protected readonly i18n = inject(I18nService);
  readonly #el = inject<ElementRef<HTMLElement>>(ElementRef);
  /** testid の前置き(副ペインは pane-<位置>-)。 */
  readonly prefix = input('');
  readonly closed = output<void>();

  protected outside(e: PointerEvent): void {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (this.#el.nativeElement.contains(t) || t.closest('[data-pano-adjust-toggle]') !== null) return;
    this.closed.emit();
  }
}
