// 中央パネルのペインの左上のメニュー(詳細設計 §58.6、機能設計 §58.4・§58.13)。種類・立面の向き・クロップの選び方・段の左右の分割・上下の分割を選び、
// 新しいレイアウトを changed で返す(保存は呼び手)。外のクリックと Escape で閉じる。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { ELEVATION_FACINGS, PANE_CROPS, type CenterLayout, type ElevationFacing, type PaneCrop, type PaneKind } from '../../shared/bridge-api.ts';
import { isPrimary, paneAt, paneChoices, setCenterSplit, setPaneCrop, setPaneFacing, setPaneKind, setRowSplit, type PaneSlot } from '../../shared/center-layout.ts';
import { I18nService } from '../services/i18n.service.ts';

@Component({
  selector: 'sv-pane-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'open.set(false)' },
  template: `
    <button type="button" class="menu-btn" [attr.data-testid]="'pane-menu-' + slot()" [class.on]="open()" [attr.aria-expanded]="open()" [title]="title()" [attr.aria-label]="title()" (click)="open.set(!open())">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h10" /></svg>
    </button>
    @if (open()) {
      <div class="menu" role="menu" [attr.data-testid]="'pane-menu-items-' + slot()">
        @for (k of kinds(); track k) {
          <button type="button" role="menuitemradio" [attr.data-testid]="'pane-menu-kind-' + k" [attr.aria-checked]="pane().kind === k" [attr.aria-disabled]="primary() ? 'true' : null" (click)="chooseKind(k)"><span class="mark">{{ pane().kind === k ? '●' : '○' }}</span>{{ i18n.t('layout.kind.' + k) }}</button>
        }
        @if (pane().kind === 'elevation') {
          <div class="sep"></div>
          @for (f of facings; track f) {
            <button type="button" role="menuitemradio" [attr.data-testid]="'pane-menu-facing-' + f" [attr.aria-checked]="pane().facing === f" (click)="chooseFacing(f)"><span class="mark">{{ pane().facing === f ? '●' : '○' }}</span>{{ i18n.t('layout.facing.' + f) }}</button>
          }
          <div class="sep"></div>
          @for (c of crops; track c) {
            <button type="button" role="menuitemradio" [attr.data-testid]="'pane-menu-crop-' + c" [attr.aria-checked]="pane().crop === c" (click)="chooseCrop(c)"><span class="mark">{{ pane().crop === c ? '●' : '○' }}</span>{{ i18n.t('layout.crop.' + c) }}</button>
          }
        }
        <div class="sep"></div>
        @if (rowSplit()) {
          <button type="button" role="menuitem" data-testid="pane-menu-unsplit-row" (click)="emit(setRowSplit(layout(), row(), false))">{{ i18n.t('layout.unsplitRow') }}</button>
        } @else {
          <button type="button" role="menuitem" data-testid="pane-menu-split-row" (click)="emit(setRowSplit(layout(), row(), true))">{{ i18n.t('layout.splitRow') }}</button>
        }
        @if (layout().split) {
          <button type="button" role="menuitem" data-testid="pane-menu-unsplit-center" (click)="emit(setCenterSplit(layout(), false))">{{ i18n.t('layout.unsplitCenter') }}</button>
        } @else {
          <button type="button" role="menuitem" data-testid="pane-menu-split-center" (click)="emit(setCenterSplit(layout(), true))">{{ i18n.t('layout.splitCenter') }}</button>
        }
      </div>
    }
  `,
  styles: `
    :host { position: absolute; top: 8px; left: 8px; z-index: 2; }
    :host(.in-head) { top: 2px; left: 6px; }
    .menu-btn { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; color: var(--app-fg); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; opacity: 0.85; }
    .menu-btn:hover, .menu-btn.on { opacity: 1; border-color: var(--accent); }
    .menu-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
    .menu { position: absolute; top: 28px; left: 0; min-width: 190px; padding: 4px 0; z-index: var(--z-menu); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: block; width: 100%; padding: 4px 12px; font-size: 12px; color: var(--app-fg); text-align: left; white-space: nowrap; background: none; border: none; cursor: pointer; }
    .menu button:hover:not([aria-disabled='true']) { background: var(--hover-bg); }
    .menu button[aria-disabled='true'] { opacity: 0.6; cursor: default; }
    .mark { display: inline-block; width: 16px; }
    .sep { height: 1px; margin: 4px 6px; background: var(--border); }
  `,
})
export class PaneMenu {
  protected readonly i18n = inject(I18nService);
  readonly #host = inject(ElementRef<HTMLElement>);
  readonly slot = input.required<PaneSlot>();
  readonly layout = input.required<CenterLayout>();
  readonly changed = output<CenterLayout>();
  protected readonly open = signal(false);
  protected readonly facings = ELEVATION_FACINGS;
  protected readonly crops = PANE_CROPS;
  protected readonly setRowSplit = setRowSplit;
  protected readonly setCenterSplit = setCenterSplit;
  protected readonly primary = computed(() => isPrimary(this.slot()));
  protected readonly kinds = computed(() => paneChoices(this.slot()));
  protected readonly pane = computed(() => paneAt(this.layout(), this.slot()));
  protected readonly row = computed((): 'top' | 'bottom' => (this.slot().startsWith('top') ? 'top' : 'bottom'));
  protected readonly rowSplit = computed(() => this.layout()[this.row()].split);
  protected readonly title = computed(() => this.i18n.t('layout.menu', { name: this.i18n.t(this.primary() ? 'layout.primary' : `layout.kind.${this.pane().kind}`) }));

  protected chooseKind(kind: PaneKind): void {
    if (this.primary()) return;
    this.emit(setPaneKind(this.layout(), this.slot(), kind));
  }

  protected chooseFacing(facing: ElevationFacing): void {
    this.emit(setPaneFacing(this.layout(), this.slot(), facing));
  }

  protected chooseCrop(crop: PaneCrop): void {
    this.emit(setPaneCrop(this.layout(), this.slot(), crop));
  }

  protected emit(next: CenterLayout): void {
    this.open.set(false);
    if (next !== this.layout()) this.changed.emit(next);
  }

  protected outside(e: PointerEvent): void {
    if (this.open() && !(this.#host.nativeElement as HTMLElement).contains(e.target as Node)) this.open.set(false);
  }
}
