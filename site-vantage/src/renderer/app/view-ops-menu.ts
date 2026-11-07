// 帯の「視点の操作」のボタンとパネル(詳細設計 §58.17、機能設計 §58.15)。プライマリの帯(viewport.ts)と副ペインの帯(view-toolbar.ts)の両方が使う。
// 1 つのアイコンボタン(ビューの固定の間はその固定のアイコン、それ以外は視点の操作の絵)を押すか、ホバーで 100 ms 経つと、
// 選択肢をアイコン + 下に文字の格子で並べたパネルを開く(開閉の規則は hover-menu.ts)。選択肢の中身と押せる条件は呼び手が組み、押した選択肢の id を chosen で返す。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import type { OrientButton } from '../view/cloud-preset.ts';
import type { ViewLock } from '../view/view-lock.ts';
import { I18nService } from '../services/i18n.service.ts';
import { HoverMenu } from './hover-menu.ts';
import { OrientIcon } from './orient-icon.ts';
import { ViewLockIcon } from './view-lock-icon.ts';

/** 選択肢の絵柄。向き・固定は既存の部品(OrientIcon・ViewLockIcon)で描く。 */
export type ViewOpsIcon =
  | 'orbit'
  | 'projection'
  | 'crop'
  | 'crop-own'
  | 'crop-linked'
  | { readonly orient: OrientButton }
  | { readonly lock: ViewLockOn };

/** パネルの 1 つの選択肢。 */
export interface ViewOpsItem {
  /** testid(前置きを除く。今までの帯のボタンと同じ名前)と chosen で返す値。 */
  readonly id: string;
  /** 下に出す短い名前の辞書の鍵。 */
  readonly label: string;
  /** title と aria-label の辞書の鍵(今までの帯のボタンと同じ)。 */
  readonly title: string;
  readonly icon: ViewOpsIcon;
  /** 入切の状態(押すだけの選択肢は null。aria-pressed を付けない)。 */
  readonly on: boolean | null;
  readonly disabled: boolean;
}

/** パネルの 1 つの段(題と選択肢)。 */
export interface ViewOpsGroup {
  /** 段の題の辞書の鍵。 */
  readonly title: string;
  readonly items: readonly ViewOpsItem[];
}

/** 固定の種類(none を除く)。 */
export type ViewLockOn = Exclude<ViewLock, 'none'>;
/** 固定の選択肢の並び(機能設計 §60.3)。 */
export const VIEW_LOCK_OPS: readonly ViewLockOn[] = ['top', 'bottom', 'side'];
/** 段の題の鍵(カメラ・向き・固定)。 */
export const VIEW_OPS_TITLES = { camera: 'view.ops.camera', orient: 'view.orientLabel', lock: 'view.lockLabel' } as const;
/** 向きの選択肢の題(今までの帯のボタンと同じ)と短い名前。 */
const ORIENT_KEYS: Readonly<Record<OrientButton, { readonly title: string; readonly label: string }>> = {
  top: { title: 'view.orientTop', label: 'view.ops.top' },
  bottom: { title: 'view.orientBottom', label: 'view.ops.bottom' },
  side: { title: 'view.orientSide', label: 'view.ops.side' },
  bird: { title: 'view.orientBird', label: 'view.ops.bird' },
};
/** 固定の選択肢の題(今までの帯のボタンと同じ)と短い名前。 */
const LOCK_KEYS: Readonly<Record<ViewLockOn, { readonly title: string; readonly label: string }>> = {
  top: { title: 'view.lockTop', label: 'view.ops.lockTop' },
  bottom: { title: 'view.lockBottom', label: 'view.ops.lockBottom' },
  side: { title: 'view.lockSide', label: 'view.ops.lockSide' },
};

/** 向きの段(押すだけ。id は view-orient-<向き>)。 */
export function orientOps(buttons: readonly OrientButton[], disabled: boolean): ViewOpsGroup {
  return { title: VIEW_OPS_TITLES.orient, items: buttons.map((b) => ({ id: 'view-orient-' + b, ...ORIENT_KEYS[b], icon: { orient: b }, on: null, disabled })) };
}

/** 固定の段(今の固定を押した見た目。id は view-lock-<種類>)。 */
export function lockOps(lock: ViewLock, disabled: boolean): ViewOpsGroup {
  return { title: VIEW_OPS_TITLES.lock, items: VIEW_LOCK_OPS.map((b) => ({ id: 'view-lock-' + b, ...LOCK_KEYS[b], icon: { lock: b }, on: lock === b, disabled })) };
}

/** chosen の id を向き・固定・その他に分ける(呼び手の振り分け)。 */
export function parseViewOp(id: string): { readonly kind: 'orient'; readonly orient: OrientButton } | { readonly kind: 'lock'; readonly lock: ViewLockOn } | { readonly kind: 'other'; readonly id: string } {
  const orient = id.startsWith('view-orient-') ? id.slice('view-orient-'.length) : null;
  if (orient !== null && orient in ORIENT_KEYS) return { kind: 'orient', orient: orient as OrientButton };
  const lock = id.startsWith('view-lock-') ? id.slice('view-lock-'.length) : null;
  if (lock !== null && lock in LOCK_KEYS) return { kind: 'lock', lock: lock as ViewLockOn };
  return { kind: 'other', id };
}

@Component({
  selector: 'sv-view-ops-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OrientIcon, ViewLockIcon],
  host: { '(pointerenter)': 'menu.enter()', '(pointerleave)': 'menu.leave()', '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'menu.close()' },
  template: `
    <button type="button" class="btn icon-btn ops-btn" [attr.data-testid]="prefix() + 'view-menu'" [class.on]="lock() !== 'none'" [attr.aria-expanded]="menu.open()" aria-haspopup="true" [title]="i18n.t('view.ops.menu')" [attr.aria-label]="i18n.t('view.ops.menu')" (click)="menu.click()">
      @if (lockIcon(); as l) {
        <sv-view-lock-icon [name]="l" />
      } @else {
          <!-- 視点の操作: カメラと、その上を回る弧の矢印。 -->
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 7.5h7v5.5H2z" />
            <path d="M9 9.2l4.5-2.2v6.5L9 11.3" />
            <path d="M3 5.2C5 2.6 10.6 2.4 13 4.8M11.4 3.1l1.6 1.7-2.1.6" />
          </svg>
      }
    </button>
    @if (menu.open()) {
      <div class="panel" role="dialog" [attr.data-testid]="prefix() + 'view-menu-panel'" [attr.aria-label]="i18n.t('view.ops.menu')">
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
                  @case ('projection') {
                    <!-- 平行投影の箱(奥の辺が手前の辺と平行のまま縮まない)。 -->
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2 5.5h8.5V14H2z" />
                      <path d="M2 5.5 5.5 2H14v8.5L10.5 14M10.5 5.5 14 2" />
                    </svg>
                  }
                  @default {
                    <!-- 切り抜きの枠(互いに角を欠いた 2 本の L)と、独立 = 中の小さな箱・連動 = 中の鎖。 -->
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4.5 1.5v10h10" />
                      <path d="M1.5 4.5h10v10" />
                      @if (it.icon === 'crop-own') {
                        <path d="M6.5 6.5h3v3h-3z" />
                      } @else if (it.icon === 'crop-linked') {
                        <path d="M6 9.5h1.5a1.5 1.5 0 0 0 0-3H7M10 6.5H8.5a1.5 1.5 0 0 0 0 3H9M7 8h2" />
                      }
                    </svg>
                  }
                }
                <span>{{ i18n.t(it.label) }}</span>
              </button>
            }
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    .ops-btn { box-sizing: border-box; height: 30px; min-width: 32px; display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; }
    .ops-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .ops-btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .ops-btn.on:hover:not([aria-disabled='true']) { background: var(--accent); }
    /* パネルはボタンの下、右端をボタンにそろえる(帯の右寄りに置くため)。 */
    .panel { position: absolute; top: 34px; right: 0; z-index: var(--z-menu); width: 248px; padding: 8px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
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
export class ViewOpsMenu {
  protected readonly i18n = inject(I18nService);
  readonly #el = inject<ElementRef<HTMLElement>>(ElementRef);
  /** testid の前置き(副ペインは pane-<位置>-)。 */
  readonly prefix = input('');
  /** 今のビューの固定(ボタンの絵柄と押した見た目)。 */
  readonly lock = input.required<ViewLock>();
  readonly groups = input.required<readonly ViewOpsGroup[]>();
  /** 押した選択肢の id。 */
  readonly chosen = output<string>();
  protected readonly menu = new HoverMenu();
  /** ボタンに出す固定のアイコン(固定していなければ null で、視点の操作の絵)。 */
  protected readonly lockIcon = computed(() => {
    const l = this.lock();
    return l === 'none' ? null : l;
  });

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

  protected outside(e: PointerEvent): void {
    if (!this.menu.open()) return;
    const t = e.target;
    if (t instanceof Node && this.#el.nativeElement.contains(t)) return;
    this.menu.close();
  }
}
