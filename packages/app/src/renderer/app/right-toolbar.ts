// 右ツールバー(詳細設計 §22.4、機能設計 §21)。画面の右端の縦のアイコンで右パネルの区画を開閉・切り替える。
// 見た目は mmview2 の右ツールバー(app.scss の .right-toolbar・.icon-button.tool)を写す。部品は取り込まない。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import type { RightSectionId } from '../../shared/right-sections.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MeshService } from '../services/mesh.service.ts';
import { Model3dStorageService } from '../services/model3d-storage.service.ts';
import { PlateService } from '../services/plate.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { unsupportedTitle } from '../services/bundle-entry.ts';
import { SiteService } from '../services/site.service.ts';
import { RIGHT_SECTION_ICONS, RIGHT_SECTION_LABEL_KEYS, RIGHT_SECTION_UNSUPPORTED_KEYS, RIGHT_TOOLBAR_BOTTOM, RIGHT_TOOLBAR_MORE_ICON, bottomHeight, disabledRightSections, foldTopItems, hiddenSections, pressSection, shownSection, topItems } from './right-toolbar-layout.ts';

@Component({
  selector: 'sv-right-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onDocumentPointerDown($event)', '(document:keydown.escape)': 'moreOpen.set(false)' },
  template: `
    <div class="top" role="toolbar" aria-orientation="vertical" [attr.aria-label]="i18n.t('rightToolbar.label')">
      @for (item of items(); track item.id; let i = $index) {
        @if (i < fold().visibleCount) {
          @if (item.divider) {
            <div class="divider" data-testid="right-toolbar-divider" aria-hidden="true"></div>
          }
          <button type="button" class="tool" [class.selected]="shown() === item.id" [attr.data-testid]="'right-tool-' + item.id" [disabled]="disabled().has(item.id)" [title]="title(item.id)" [attr.aria-label]="title(item.id)" [attr.aria-pressed]="shown() === item.id" (click)="press(item.id)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons[item.id]" /></svg>
          </button>
        }
      }
      @if (fold().overflowCount > 0) {
        <div class="more-wrap">
          <button type="button" class="tool" data-testid="right-toolbar-more" [class.selected]="overflowShown()" [title]="i18n.t('rightToolbar.more')" [attr.aria-label]="i18n.t('rightToolbar.more')" [attr.aria-expanded]="moreOpen()" (click)="moreOpen.set(!moreOpen())">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path class="dots" [attr.d]="moreIcon" /></svg>
          </button>
          @if (moreOpen()) {
            <div class="menu" role="menu">
              @for (item of overflow(); track item.id) {
                <button type="button" role="menuitem" [class.selected]="shown() === item.id" [attr.data-testid]="'right-toolbar-more-' + item.id" [disabled]="disabled().has(item.id)" [title]="disabled().has(item.id) ? title(item.id) : null" (click)="press(item.id)">
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons[item.id]" /></svg>
                  <span>{{ i18n.t(labels[item.id]) }}</span>
                </button>
              }
            </div>
          }
        </div>
      }
    </div>
    @if (bottom.length > 0) {
    <div class="bottom" role="toolbar" aria-orientation="vertical" [attr.aria-label]="i18n.t('rightToolbar.label')">
      @for (id of bottom; track id) {
        <button type="button" class="tool" [class.selected]="shown() === id" [attr.data-testid]="'right-tool-' + id" [disabled]="disabled().has(id)" [title]="title(id)" [attr.aria-label]="title(id)" [attr.aria-pressed]="shown() === id" (click)="press(id)">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons[id]" /></svg>
        </button>
      }
    </div>
    }
  `,
  styles: `
    :host { position: relative; z-index: var(--z-menu); display: flex; flex-direction: column; justify-content: space-between; width: 40px; min-height: 0; overflow: visible;
      background: var(--surface); box-shadow: inset 1px 0 0 var(--border); }
    .top, .bottom { flex: none; display: flex; flex-direction: column; }
    .bottom { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--border); }
    .divider { flex: none; height: 1px; margin: 4px 0; background: var(--border); }
    button { padding: 0; color: var(--app-fg); background: transparent; border: none; cursor: pointer; }
    .tool { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; }
    .tool:hover:not(:disabled) { background: var(--hover-bg); }
    .tool:disabled, .menu button:disabled { opacity: 0.35; cursor: default; }
    .tool.selected { background: var(--active-bg); color: var(--accent); }
    svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    svg .dots { stroke-width: 2.2; }
    .more-wrap { position: relative; }
    .menu { position: absolute; right: calc(100% + 2px); top: 0; min-width: 180px; padding: 4px 0; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: flex; align-items: center; column-gap: 8px; width: 100%; padding: 5px 12px; font-size: 12px; text-align: left; white-space: nowrap; }
    .menu button:hover:not(:disabled) { background: var(--hover-bg); }
    .menu button.selected { color: var(--accent); }
    .menu svg { width: 16px; height: 16px; flex: none; }
  `,
})
export class RightToolbar {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  readonly #storage = inject(Model3dStorageService);
  readonly #plate = inject(PlateService);
  readonly #mesh = inject(MeshService);
  readonly #site = inject(SiteService);
  readonly #host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly labels = RIGHT_SECTION_LABEL_KEYS;
  protected readonly icons = RIGHT_SECTION_ICONS;
  protected readonly moreIcon = RIGHT_TOOLBAR_MORE_ICON;
  protected readonly bottom = RIGHT_TOOLBAR_BOTTOM;
  protected readonly moreOpen = signal(false);
  /** 自分の高さ(ResizeObserver で測る)。 */
  readonly #height = signal(0);

  readonly #right = computed(() => this.#settings.settings().panels.right);
  readonly #hidden = computed(() => hiddenSections({ plate: this.#plate.section().kind, mesh: this.#mesh.kind() }));
  /** 開いているサイトが持たない機能の区画(押せない。詳細設計 §72.7.6)。 */
  protected readonly disabled = computed(() => disabledRightSections(this.#site.capabilities()));
  /** 出している区画(閉じている間は null)。 */
  protected readonly shown = computed<RightSectionId | null>(() => (this.#right().open ? shownSection(this.#right().section, this.#hidden(), this.disabled()) : null));
  protected readonly items = computed(() => topItems(this.#hidden()));
  protected readonly fold = computed(() => foldTopItems(this.items(), this.#height() - bottomHeight()));
  protected readonly overflow = computed(() => this.items().slice(this.fold().visibleCount));
  protected readonly overflowShown = computed(() => this.overflow().some((item) => item.id === this.shown()));

  constructor() {
    const observer = new ResizeObserver(() => this.#height.set(this.#host.clientHeight));
    observer.observe(this.#host);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  /** ボタンの title(押せない区画は「名前 — bundle では使えません」。詳細設計 §72.7.6。マスクは「名前 — bundle を開くと使えます」。§73.5.1)。 */
  protected title(id: RightSectionId): string {
    const own = RIGHT_SECTION_UNSUPPORTED_KEYS[id];
    if (own !== undefined && this.disabled().has(id)) return this.i18n.t(own, { name: this.i18n.t(this.labels[id]) });
    return unsupportedTitle((k, p) => this.i18n.t(k, p), this.i18n.t(this.labels[id]), this.disabled().has(id));
  }

  /** アイコンの押下(機能設計 §21.4)。開閉と区画を設定へ書き、3D モデルとライブラリを出すときは保存先の状態を読み直す。 */
  protected press(id: RightSectionId): void {
    this.moreOpen.set(false);
    const cur = this.#right();
    const next = pressSection(cur.open, this.shown() ?? cur.section, id);
    // 閉じるときは覚えた区画を書き換えない(既定の区画を代わりに出していた間も。機能設計 §21.6)。
    const section = next.open ? next.section : cur.section;
    void this.#settings.patch({ panels: { right: { ...(next.open !== cur.open ? { open: next.open } : {}), ...(section !== cur.section ? { section } : {}) } } });
    if (next.open && (section === 'models' || section === 'library')) void this.#storage.refreshStatus();
  }

  protected onDocumentPointerDown(event: PointerEvent): void {
    if (this.moreOpen() && !(event.target instanceof Node && this.#host.contains(event.target))) this.moreOpen.set(false);
  }
}
