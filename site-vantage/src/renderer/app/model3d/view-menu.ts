// 3D 表示のメニュー(機能設計 §13.11.1)。右ボタンを 3 px 以内で離した位置に開き、Escape・外の押下・視点の操作で閉じる。
// 「3D モデル読込」は開いた位置で点か面を拾えたときだけ押せる。出す条件(サイト・保存先・配置に書ける)は開く側が見る。
// 「パノラマで見る」(詳細設計 §21.4.8)は pano が真のときだけ先頭に出す。place が偽なら 3D モデルの 3 項目を出さない。
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';

export type ViewMenuItem = 'pano' | 'load' | 'loadAtOrigin' | 'fromLibrary';

@Component({
  selector: 'sv-view-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()', '(document:pointerdown)': 'closed.emit()' },
  template: `
    <div class="menu" role="menu" data-testid="view-menu" [style.left.px]="x()" [style.top.px]="y()" (pointerdown)="$event.stopPropagation()" (contextmenu)="$event.preventDefault()">
      @if (pano()) {
        <button type="button" role="menuitem" data-testid="view-menu-pano" (click)="chosen.emit('pano')">{{ i18n.t('panoView.menu') }}</button>
      }
      @if (place()) {
        <button type="button" role="menuitem" data-testid="view-menu-load" [disabled]="!hit()" (click)="chosen.emit('load')">{{ i18n.t('model3d.menu.load') }}</button>
        <button type="button" role="menuitem" data-testid="view-menu-load-origin" (click)="chosen.emit('loadAtOrigin')">{{ i18n.t('model3d.menu.loadAtOrigin') }}</button>
        <button type="button" role="menuitem" data-testid="view-menu-library" (click)="chosen.emit('fromLibrary')">{{ i18n.t('model3d.menu.fromLibrary') }}</button>
      }
    </div>
  `,
  styles: `
    .menu { position: absolute; z-index: var(--z-menu); display: flex; flex-direction: column; min-width: 200px; padding: 4px 0; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    button { padding: 6px 12px; font-size: 12px; text-align: left; color: var(--app-fg); background: none; border: none; cursor: pointer; }
    button:hover:not(:disabled) { background: var(--hover-bg); }
    button:disabled { color: var(--muted); cursor: default; }
  `,
})
export class ViewMenu {
  protected readonly i18n = inject(I18nService);
  readonly x = input.required<number>();
  readonly y = input.required<number>();
  /** 開いた位置で点か面を拾えた。 */
  readonly hit = input(false);
  /** 「パノラマで見る」を出す。 */
  readonly pano = input(false);
  /** 3D モデルの項目を出す(3D モデルを置けるとき)。 */
  readonly place = input(true);
  readonly chosen = output<ViewMenuItem>();
  readonly closed = output();
}
