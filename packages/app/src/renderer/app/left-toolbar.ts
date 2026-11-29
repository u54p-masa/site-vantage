// 左ツールバー(詳細設計 §24.4、機能設計 §23)。画面の左端の縦のアイコンで左パネルの節を開閉・切り替える。
// 見た目と押下は右ツールバー(right-toolbar.ts)の鏡写し。節は 3 つだけなので区切りと「⋯」は持たない。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { LeftSectionId } from '../../shared/left-sections.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { unsupportedTitle } from '../services/bundle-entry.ts';
import { LEFT_SECTION_ICONS, LEFT_SECTION_LABEL_KEYS, LEFT_TOOLBAR_ITEMS, disabledLeftSections, leftPanelParts, shownLeftSection, unsupportedLeftSections } from './left-toolbar-layout.ts';
import { pressSection } from './right-toolbar-layout.ts';

@Component({
  selector: 'sv-left-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="top" role="toolbar" aria-orientation="vertical" [attr.aria-label]="i18n.t('leftToolbar.label')">
      @for (id of items; track id) {
        <button type="button" class="tool" [class.selected]="shown() === id" [attr.data-testid]="'left-tool-' + id" [disabled]="disabled().has(id)" [title]="title(id)" [attr.aria-label]="title(id)" [attr.aria-pressed]="shown() === id" (click)="press(id)">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons[id]" /></svg>
        </button>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; width: 40px; min-height: 0; background: var(--surface); box-shadow: inset -1px 0 0 var(--border); }
    .top { flex: none; display: flex; flex-direction: column; }
    button { padding: 0; color: var(--app-fg); background: transparent; border: none; cursor: pointer; }
    .tool { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; }
    .tool:hover:not(:disabled) { background: var(--hover-bg); }
    .tool.selected { background: var(--active-bg); color: var(--accent); }
    .tool:disabled { opacity: 0.35; cursor: default; }
    svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class LeftToolbar {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  readonly #instances = inject(InstanceService);
  readonly #site = inject(SiteService);
  protected readonly items = LEFT_TOOLBAR_ITEMS;
  protected readonly labels = LEFT_SECTION_LABEL_KEYS;
  protected readonly icons = LEFT_SECTION_ICONS;

  readonly #left = computed(() => this.#settings.settings().panels.left);
  readonly #parts = computed(() => {
    const s = this.#instances.selected();
    return leftPanelParts({ selected: s !== null, loggedIn: s?.auth === 'loggedIn', offlineSites: this.#site.sites().length > 0 || this.#site.selectedSite() !== null });
  });
  protected readonly disabled = computed(() => disabledLeftSections(this.#parts(), this.#site.selectedSite() !== null, this.#site.capabilities()));
  /** 開いているサイトが持たない機能の節(ツールチップに理由を出す。詳細設計 §72.7.6)。 */
  readonly #unsupported = computed(() => unsupportedLeftSections(this.#site.capabilities()));
  /** 出している節(閉じている間は null)。 */
  protected readonly shown = computed<LeftSectionId | null>(() => (this.#left().open ? shownLeftSection(this.#left().section, this.disabled()) : null));

  /** ボタンの title(機能の有無で押せない節は「名前 — bundle では使えません」。詳細設計 §72.7.6)。 */
  protected title(id: LeftSectionId): string {
    return unsupportedTitle((k, p) => this.i18n.t(k, p), this.i18n.t(this.labels[id]), this.#unsupported().has(id));
  }

  /** アイコンの押下(機能設計 §23.4)。開閉と節を設定へ書く。閉じるときは覚えた節を書き換えない(§23.6)。 */
  protected press(id: LeftSectionId): void {
    const cur = this.#left();
    const next = pressSection<LeftSectionId>(cur.open, this.shown() ?? cur.section, id);
    const section = next.open ? next.section : cur.section;
    void this.#settings.patch({ panels: { left: { ...(next.open !== cur.open ? { open: next.open } : {}), ...(section !== cur.section ? { section } : {}) } } });
  }
}
