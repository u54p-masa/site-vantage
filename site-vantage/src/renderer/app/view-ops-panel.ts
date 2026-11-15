// 「視点の操作」のパネルの中身(詳細設計 §58.17.1、機能設計 §58.15)。段の題と 4 列の格子に選択肢をアイコン + 下に文字で並べ、押した選択肢の id を chosen で返す。
// 外枠はプライマリがフローティング(view-ops-floating.ts)、副ペインがポップオーバー(view-ops-menu.ts の ViewOpsMenu)で、開閉・位置・状態はこの部品に持たせない。
// 段の中身と押せる条件は呼び手(Viewport・ViewToolbar)が組む。選択肢を押してもパネルは閉じない。
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import type { OrientButton } from '../view/cloud-preset.ts';
import { I18nService } from '../services/i18n.service.ts';
import { OrientIcon } from './orient-icon.ts';
import type { ViewLockOn, ViewOpsGroup, ViewOpsIcon } from './view-ops-menu.ts';
import { ViewLockIcon } from './view-lock-icon.ts';

@Component({
  selector: 'sv-view-ops-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OrientIcon, ViewLockIcon],
  template: `
    @for (g of groups(); track g.title) {
      <div class="group-title">{{ i18n.t(g.title) }}</div>
      <div class="grid" role="group" [attr.aria-label]="i18n.t(g.title)">
        @for (it of g.items; track it.id) {
          <button type="button" class="shortcut" [attr.data-testid]="prefix() + it.id" [class.active]="it.on === true" [attr.aria-pressed]="it.on" [disabled]="it.disabled" [title]="i18n.t(it.title)" [attr.aria-label]="i18n.t(it.title)" (click)="chosen.emit(it.id)">
            @switch (kindOf(it.icon)) {
              @case ('orient') {
                <sv-orient-icon [name]="orientOf(it.icon)" />
              }
              @case ('lock') {
                <sv-view-lock-icon [name]="lockOf(it.icon)" />
              }
              @case ('orbit') {
                <!-- 注視点(中の点)の周りの傾いた軌道と、その上のカメラ(塗りの点)。 -->
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <ellipse cx="8" cy="8" rx="6.6" ry="2.9" transform="rotate(-20 8 8)" />
                  <circle class="dot" cx="8" cy="8" r="1.3" />
                  <circle class="dot" cx="13.6" cy="5.6" r="1.2" />
                </svg>
              }
              @default {
                <!-- 平行投影の箱(奥の辺が手前の辺と平行のまま縮まない)。 -->
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2 5.5h8.5V14H2z" />
                  <path d="M2 5.5 5.5 2H14v8.5L10.5 14M10.5 5.5 14 2" />
                </svg>
              }
            }
            <span>{{ i18n.t(it.label) }}</span>
          </button>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; font-size: 12px; }
    .group-title { margin: 2px 0 6px; font-weight: 600; color: var(--app-fg); }
    .group-title:not(:first-child) { margin-top: 8px; }
    /* 3D モデルの操作パネルの .mode-shortcut-grid と同じ 44 px の段・4 px の隙間(表示設定のパネルの .shortcut-grid と同じ)。 */
    .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; }
    .shortcut { min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .shortcut:hover:not(.active):not(:disabled) { border-color: var(--accent); }
    .shortcut:active:not(:disabled) { transform: scale(0.96); }
    .shortcut:disabled { opacity: 0.45; cursor: default; }
    .shortcut.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .shortcut svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .shortcut svg .dot { fill: currentColor; stroke: none; }
    .shortcut span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; line-height: 1.15; color: var(--muted); }
    .shortcut.active span { color: var(--app-fg); }
  `,
})
export class ViewOpsPanel {
  protected readonly i18n = inject(I18nService);
  /** 選択肢の testid の前置き(副ペインは pane-<位置>-、プライマリは空)。 */
  readonly prefix = input('');
  readonly groups = input.required<readonly ViewOpsGroup[]>();
  /** 押した選択肢の id。 */
  readonly chosen = output<string>();

  protected kindOf(icon: ViewOpsIcon): string {
    if (typeof icon === 'string') return icon;
    return 'orient' in icon ? 'orient' : 'lock';
  }

  protected orientOf(icon: ViewOpsIcon): OrientButton {
    return typeof icon === 'object' && 'orient' in icon ? icon.orient : 'top';
  }

  protected lockOf(icon: ViewOpsIcon): ViewLockOn {
    return typeof icon === 'object' && 'lock' in icon ? icon.lock : 'top';
  }
}
