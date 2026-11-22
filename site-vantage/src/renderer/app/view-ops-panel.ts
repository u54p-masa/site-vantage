// 「視点の操作」のパネルの中身(詳細設計 §58.17.1、機能設計 §58.15)。上にカメラの段、下に向きと鍵の組の段を 4 列の格子で並べ、押した選択肢の id を chosen で返す。段の題は出さない。
// 組は向きのボタン(アイコン + 下に短い名前)の右に幅 20 px の鍵(錠前だけ)を継ぎ目なしで付け、外枠 1 つで囲む(view-lock 詳細設計 §60.6)。
// 外枠はプライマリがフローティング(view-ops-floating.ts)、副ペインがポップオーバー(view-ops-menu.ts の ViewOpsMenu)で、開閉・位置・状態はこの部品に持たせない。
// 中身と押せる条件は呼び手(Viewport・ViewToolbar)が組む。選択肢を押してもパネルは閉じない。
// 寸法と色は mmview2 の view-preset-view-ops.scss と同じ数をここに持つ(import しない)。
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { OrientIcon } from './orient-icon.ts';
import type { ViewOpsContent } from './view-ops-menu.ts';

@Component({
  selector: 'sv-view-ops-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OrientIcon],
  template: `
    <div class="grid camera">
      @for (it of ops().camera; track it.id) {
        <button type="button" class="shortcut" [attr.data-testid]="prefix() + it.id" [class.active]="it.on === true" [attr.aria-pressed]="it.on" [disabled]="it.disabled" [title]="i18n.t(it.title)" [attr.aria-label]="i18n.t(it.title)" (click)="chosen.emit(it.id)">
          @if (it.icon === 'orbit') {
            <!-- 注視点(中の点)の周りの傾いた軌道と、その上のカメラ(塗りの点)。 -->
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <ellipse cx="8" cy="8" rx="6.6" ry="2.9" transform="rotate(-20 8 8)" />
              <circle class="dot" cx="8" cy="8" r="1.3" />
              <circle class="dot" cx="13.6" cy="5.6" r="1.2" />
            </svg>
          } @else {
            <!-- 平行投影の箱(奥の辺が手前の辺と平行のまま縮まない)。 -->
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 5.5h8.5V14H2z" />
              <path d="M2 5.5 5.5 2H14v8.5L10.5 14M10.5 5.5 14 2" />
            </svg>
          }
          @if (it.label !== null) {
            <span>{{ i18n.t(it.label) }}</span>
          }
        </button>
      }
    </div>
    <div class="grid pairs">
      @for (p of ops().pairs; track p.id) {
        <div class="pair" [class]="'pair-' + p.id" [class.active]="p.active" role="group" [attr.aria-label]="i18n.t(p.orient.title)">
          <button type="button" class="shortcut" [attr.data-testid]="prefix() + p.orient.id" [disabled]="p.orient.disabled" [title]="i18n.t(p.orient.title)" [attr.aria-label]="i18n.t(p.orient.title)" (click)="chosen.emit(p.orient.id)">
            <sv-orient-icon [name]="p.id" />
            @if (p.orient.label !== null) {
              <span>{{ i18n.t(p.orient.label) }}</span>
            }
          </button>
          <button type="button" class="lock" [attr.data-testid]="prefix() + p.lock.id" [attr.aria-pressed]="p.lock.on" [disabled]="p.lock.disabled" [title]="i18n.t(p.lock.title)" [attr.aria-label]="i18n.t(p.lock.title)" (click)="chosen.emit(p.lock.id)">
            <!-- 種類によらない錠前(つる・胴・鍵穴)。 -->
            <svg class="lock-icon" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" />
              <rect x="4" y="9" width="12" height="9" rx="1.6" />
              <path d="M10 12.4v2.2" />
            </svg>
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; font-size: 12px; }
    /* 3D モデルの操作パネルの .mode-shortcut-grid と同じ 44 px の段・4 px の隙間(表示設定のパネルの .shortcut-grid と同じ)。 */
    .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; }
    .grid + .grid { margin-top: 4px; }
    .shortcut { min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 1px 3px; color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .shortcut:active:not(:disabled) { transform: scale(0.96); }
    .shortcut svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .shortcut svg .dot { fill: currentColor; stroke: none; }
    .shortcut span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; line-height: 1.15; color: var(--muted); }
    .shortcut:disabled, .lock:disabled { opacity: 0.45; cursor: default; }
    .shortcut:focus-visible, .lock:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--accent); }
    /* カメラの段の選択肢(1 つずつ外枠を持つ)。 */
    .camera .shortcut { border: 1px solid var(--border); border-radius: 4px; background: var(--surface); }
    .camera .shortcut:hover:not(.active):not(:disabled) { border-color: var(--accent); }
    .camera .shortcut.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .camera .shortcut.active span { color: var(--app-fg); }
    /* 組(外枠 1 px・角丸 4 px で向きのボタンと鍵を囲む。残りの幅と 20 px の 2 列)。 */
    .pair { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) 20px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; transition: border-color 0.1s ease; }
    .pair:not(.active):has(> :not(:disabled):hover) { border-color: var(--accent); }
    .pair > .shortcut { background: transparent; border: none; border-radius: 0; }
    /* 鍵(幅 20 px・錠前のアイコンだけ。向きのボタンとは 1 px の仕切り線)。 */
    .lock { min-width: 0; display: flex; align-items: center; justify-content: center; padding: 0; color: var(--muted); background: color-mix(in srgb, var(--app-fg) 4%, transparent); border: none; border-left: 1px solid var(--border); border-radius: 0; cursor: pointer; }
    .lock:hover:not(:disabled) { color: var(--accent); }
    .lock-icon { flex: none; width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
    /* 入っている組(固定。アクセント色の枠と淡い地を本体と鍵の両方に)。 */
    .pair.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .pair.active .lock { color: var(--accent); background: transparent; border-left-color: var(--accent); }
    /* 入っている組の向きのボタンは押せないが淡くせず、アクセント色で描く。 */
    .pair.active .shortcut:disabled { opacity: 1; color: var(--accent); }
    .pair.active .shortcut span { color: var(--accent); }
  `,
})
export class ViewOpsPanel {
  protected readonly i18n = inject(I18nService);
  /** 選択肢の testid の前置き(副ペインは pane-<位置>-、プライマリは空)。 */
  readonly prefix = input('');
  /** 中身(カメラの選択肢と向きと鍵の組)。 */
  readonly ops = input.required<ViewOpsContent>();
  /** 押した選択肢の id。 */
  readonly chosen = output<string>();
}
