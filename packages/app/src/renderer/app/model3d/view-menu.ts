// 3D 表示のメニュー(機能設計 §13.11.1)。右ボタンを 3 px 以内で離した位置に開き、Escape・外の押下・視点の操作で閉じる。
// 「3D モデルを追加」は開いた位置で点か面を拾えたときだけ押せる。出す条件(サイト・保存先・配置に書ける)は開く側が見る。
// 各項目の先頭にアイコン(sv-m3d-icon)を付ける。「パノラマで見る」と「原点を合わせて読込」は 2026-11-07 のユーザー指示で除いた。place が偽なら項目を出さない。
// 「多角形を追加」「矩形を追加」(詳細設計 §69.9)は place が真で、点群の表示(draw が真)のときだけ出し、いつも押せる。
// 「スペースクリアを追加」(詳細設計 §62.22)は clearSpace が真(開いた位置で点群に当たり、セッションを始められる)のときだけ、place によらず出す。
// 「マスクを追加」(詳細設計 §73.6.2)は addMask が真(スペースクリアと同じ当たりがあり、マスクの追加を始められる)のときだけ、「スペースクリアを追加」の下に出す。
// 「現在のビューを保存」(詳細設計 §70.10)は savePreset が真のときに最後に出す(点群とパノラマのどちらの表示でも、当たりによらない)。
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { RIGHT_SECTION_ICONS } from '../right-toolbar-layout.ts';
import { Model3dIcon } from './model3d-icon.ts';

export type ViewMenuItem = 'load' | 'fromLibrary' | 'drawPolygon' | 'drawRect' | 'hideVolume' | 'mask' | 'savePreset';

@Component({
  selector: 'sv-view-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon],
  host: { '(document:keydown.escape)': 'closed.emit()', '(document:pointerdown)': 'closed.emit()' },
  template: `
    <div class="menu" role="menu" data-testid="view-menu" [style.left.px]="x()" [style.top.px]="y()" (pointerdown)="$event.stopPropagation()" (contextmenu)="$event.preventDefault()">
      @if (place()) {
        <button type="button" role="menuitem" data-testid="view-menu-load" [disabled]="!hit()" (click)="chosen.emit('load')"><sv-m3d-icon name="addModel" /><span>{{ i18n.t('model3d.menu.load') }}</span></button>
        <button type="button" role="menuitem" data-testid="view-menu-library" (click)="chosen.emit('fromLibrary')"><sv-m3d-icon name="library" /><span>{{ i18n.t('model3d.menu.fromLibrary') }}</span></button>
        @if (draw()) {
          <button type="button" role="menuitem" data-testid="view-menu-draw-polygon" (click)="chosen.emit('drawPolygon')"><sv-m3d-icon name="drawPolygon" /><span>{{ i18n.t('model3d.menu.drawPolygon') }}</span></button>
          <button type="button" role="menuitem" data-testid="view-menu-draw-rect" (click)="chosen.emit('drawRect')"><sv-m3d-icon name="drawRect" /><span>{{ i18n.t('model3d.menu.drawRect') }}</span></button>
        }
      }
      @if (clearSpace()) {
        <button type="button" role="menuitem" data-testid="view-menu-hide-volume" (click)="chosen.emit('hideVolume')"><sv-m3d-icon name="clearSpace" /><span>{{ i18n.t('hideVolume.menu.add') }}</span></button>
      }
      @if (addMask()) {
        <button type="button" role="menuitem" data-testid="view-menu-mask" (click)="chosen.emit('mask')"><svg class="menu-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path [attr.d]="maskIcon" /></svg><span>{{ i18n.t('mask.menu.add') }}</span></button>
      }
      @if (savePreset()) {
        <button type="button" role="menuitem" data-testid="view-menu-save-preset" (click)="chosen.emit('savePreset')"><svg class="menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21zM12 7v6M9 10h6" /></svg><span>{{ i18n.t('viewPreset.menu.save') }}</span></button>
      }
    </div>
  `,
  styles: `
    .menu { position: absolute; z-index: var(--z-menu); display: flex; flex-direction: column; min-width: 200px; padding: 4px 0; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    button { display: flex; align-items: center; gap: 8px; padding: 6px 12px; font-size: 12px; text-align: left; color: var(--app-fg); background: none; border: none; cursor: pointer; }
    button sv-m3d-icon, button .menu-icon { flex: none; width: 16px; height: 16px; }
    button:hover:not(:disabled) { background: var(--hover-bg); }
    button:disabled { color: var(--muted); cursor: default; }
  `,
})
export class ViewMenu {
  protected readonly i18n = inject(I18nService);
  /** マスクの項目の絵柄(右ツールバーの区画の絵柄と同じ)。 */
  protected readonly maskIcon = RIGHT_SECTION_ICONS.mask;
  readonly x = input.required<number>();
  readonly y = input.required<number>();
  /** 開いた位置で点か面を拾えた。 */
  readonly hit = input(false);
  /** 3D モデルの項目を出す(3D モデルを置けるとき)。 */
  readonly place = input(true);
  /** 描画の項目を出す(点群の表示のとき。詳細設計 §69.9)。 */
  readonly draw = input(false);
  /** スペースクリアの項目を出す(詳細設計 §62.22)。 */
  readonly clearSpace = input(false);
  /** 「マスクを追加」を出す(詳細設計 §73.6.2。スペースクリアの項目の後ろ)。 */
  readonly addMask = input(false);
  /** 「現在のビューを保存」を出す(詳細設計 §70.10。スペースクリアの項目の後ろ)。 */
  readonly savePreset = input(false);
  readonly chosen = output<ViewMenuItem>();
  readonly closed = output();
}
