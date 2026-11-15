// 帯の「視点の操作」の段の型と組み立て、ボタンの絵柄、副ペインのボタンとポップオーバー(詳細設計 §58.17.2・§58.17.5、機能設計 §58.15)。
// クロップは 2026-11-07 に帯の独立したボタン(crop-popover.ts。詳細設計 §10.15.5)へ移した。
// 段の組み立てと絵柄(ViewOpsGlyph)はプライマリの帯(viewport.ts)と副ペインの帯(view-toolbar.ts)の両方が使う。プライマリはボタンでフローティング(view-ops-floating.ts)を出し入れし、
// 副ペインは ViewOpsMenu: 1 つのアイコンボタンを押すか、ホバーで 100 ms 経つと、パネルの中身(view-ops-panel.ts)をポップオーバーで開く(開閉の規則は hover-menu.ts)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import type { OrientButton } from '../view/cloud-preset.ts';
import type { ViewLock } from '../view/view-lock.ts';
import { I18nService } from '../services/i18n.service.ts';
import { HoverMenu } from './hover-menu.ts';
import { ViewLockIcon } from './view-lock-icon.ts';
import { ViewOpsPanel } from './view-ops-panel.ts';

/** 選択肢の絵柄。向き・固定は既存の部品(OrientIcon・ViewLockIcon)で描く。 */
export type ViewOpsIcon =
  | 'orbit'
  | 'projection'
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
export const VIEW_LOCK_OPS: readonly ViewLockOn[] = ['top', 'bottom', 'side', 'bird'];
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
  bird: { title: 'view.lockBird', label: 'view.ops.lockBird' },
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

/** 帯の「視点の操作」のボタンの絵柄。固定の間はその固定のアイコン、それ以外は視点の操作の絵(カメラと、その上を回る弧の矢印)。 */
@Component({
  selector: 'sv-view-ops-glyph',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ViewLockIcon],
  template: `
    @if (lockIcon(); as l) {
      <sv-view-lock-icon [name]="l" />
    } @else {
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 7.5h7v5.5H2z" />
        <path d="M9 9.2l4.5-2.2v6.5L9 11.3" />
        <path d="M3 5.2C5 2.6 10.6 2.4 13 4.8M11.4 3.1l1.6 1.7-2.1.6" />
      </svg>
    }
  `,
  styles: `
    :host { display: inline-flex; }
    svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class ViewOpsGlyph {
  /** 今のビューの固定。 */
  readonly lock = input.required<ViewLock>();
  /** ボタンに出す固定のアイコン(固定していなければ null で、視点の操作の絵)。 */
  protected readonly lockIcon = computed(() => {
    const l = this.lock();
    return l === 'none' ? null : l;
  });
}

/** 副ペインの「視点の操作」のボタンとポップオーバー(詳細設計 §58.17.5)。 */
@Component({
  selector: 'sv-view-ops-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ViewOpsGlyph, ViewOpsPanel],
  host: { '(pointerenter)': 'menu.enter()', '(pointerleave)': 'menu.leave()', '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'menu.close()' },
  template: `
    <button type="button" class="btn icon-btn ops-btn" [attr.data-testid]="prefix() + 'view-ops'" [class.on]="lock() !== 'none'" [attr.aria-expanded]="menu.open()" aria-haspopup="true" [title]="i18n.t('view.ops.menu')" [attr.aria-label]="i18n.t('view.ops.menu')" (click)="menu.click()">
      <sv-view-ops-glyph [lock]="lock()" />
    </button>
    @if (menu.open()) {
      <div class="panel" role="dialog" [attr.data-testid]="prefix() + 'view-ops-panel'" [attr.aria-label]="i18n.t('view.ops.menu')">
        <sv-view-ops-panel [prefix]="prefix()" [groups]="groups()" (chosen)="chosen.emit($event)" />
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    .ops-btn { box-sizing: border-box; height: 30px; min-width: 32px; display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; }
    .ops-btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .ops-btn.on:hover:not([aria-disabled='true']) { background: var(--accent); }
    /* パネルはボタンの下、右端をボタンにそろえる(帯の右寄りに置くため)。 */
    .panel { position: absolute; top: 34px; right: 0; z-index: var(--z-menu); width: 248px; padding: 8px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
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

  protected outside(e: PointerEvent): void {
    if (!this.menu.open()) return;
    const t = e.target;
    if (t instanceof Node && this.#el.nativeElement.contains(t)) return;
    this.menu.close();
  }
}
