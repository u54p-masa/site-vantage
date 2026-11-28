// POI の表示の木の節(詳細設計 §33.6、機能設計 §33)。IVION Web の POIs の画面と同じく「すべて」→ グループ → 種類のチェックで印を入切し、グループの行の左の矢印で種類の行を折り畳む。
// チェックの見た目は描き直しで状態から決め直す(押したときの既定の切り替えはサービスの状態に従わせる)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { PoiFilterService } from '../services/poi-filter.service.ts';
import { PoiService } from '../services/poi.service.ts';
import type { PoiTreeGroup } from '../services/poi-tree.ts';

@Component({
  selector: 'sv-poi-tree',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'poi-tree' },
  template: `
    <div class="panel-head" data-testid="poi-tree-head">
      <span>{{ i18n.t('poiTree.title') }}</span>
      @if (ready()) {
        <span class="head-count">{{ i18n.t('poiTree.count', { shown: filter.shown(), total: filter.total() }) }}</span>
        <span class="head-tools">
          <button type="button" class="fold-all" data-testid="poi-tree-expand-all" [title]="i18n.t('poiTree.expandAll')" [attr.aria-label]="i18n.t('poiTree.expandAll')" (click)="filter.setAllCollapsed(false)">⊞</button>
          <button type="button" class="fold-all" data-testid="poi-tree-collapse-all" [title]="i18n.t('poiTree.collapseAll')" [attr.aria-label]="i18n.t('poiTree.collapseAll')" (click)="filter.setAllCollapsed(true)">⊟</button>
        </span>
      }
    </div>
    @if (message(); as text) {
      <p class="status-text" data-testid="poi-tree-message">{{ text }}</p>
    } @else {
      <ul class="rows">
        <li class="row all" data-testid="poi-tree-all">
          <button type="button" class="all-btn" data-testid="poi-tree-select-all" (click)="filter.selectAll()">{{ i18n.t('poiTree.selectAll') }}</button>
          <button type="button" class="all-btn" data-testid="poi-tree-select-none" (click)="filter.selectNone()">{{ i18n.t('poiTree.selectNone') }}</button>
          <span class="count" data-testid="poi-tree-count">{{ filter.total() }}</span>
        </li>
        @for (g of filter.tree(); track g.key) {
          @let folded = filter.isCollapsed(g);
          <li class="row group" data-testid="poi-tree-group" [attr.data-key]="g.key" [class.zero]="g.count === 0">
            <button type="button" class="toggle" data-testid="poi-tree-toggle" [attr.aria-expanded]="!folded" [attr.aria-label]="i18n.t(folded ? 'poiTree.expand' : 'poiTree.collapse')" [title]="i18n.t(folded ? 'poiTree.expand' : 'poiTree.collapse')" (click)="filter.toggleCollapsed(g)">{{ folded ? '▸' : '▾' }}</button>
            <label class="check">
              <input type="checkbox" data-testid="poi-tree-check" [checked]="filter.checkOfGroup(g) === 'on'" [indeterminate]="filter.checkOfGroup(g) === 'mixed'" (change)="onGroup(g, $event)" />
              <span class="label" [title]="g.name">{{ g.name }}</span>
            </label>
            <span class="count" data-testid="poi-tree-count">{{ g.count }}</span>
          </li>
          @for (t of folded ? [] : g.types; track t.key) {
            <li class="row type" data-testid="poi-tree-type" [attr.data-key]="t.key" [class.zero]="t.count === 0">
              <label class="check">
                <input type="checkbox" data-testid="poi-tree-check" [checked]="filter.isOn(t.key)" (change)="onType(t.key, $event)" />
                <span class="label" [title]="t.name">{{ t.name }}</span>
              </label>
              @if (iconOf(t.iconId); as url) {
                <img class="icon" [src]="url" alt="" />
              } @else {
                <span class="icon dot" aria-hidden="true"></span>
              }
              <span class="count" data-testid="poi-tree-count">{{ t.count }}</span>
            </li>
          }
        }
      </ul>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; }
    .head-count { margin-left: auto; font-weight: normal; font-size: 12px; color: var(--muted); }
    .rows { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 4px 0; }
    .row { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; font-size: 13px; }
    .row:hover { background: var(--hover-bg); }
    .all { padding-left: 30px; }
    .type { padding-left: 46px; }
    .head-tools { flex: none; display: inline-flex; gap: 2px; margin-left: 4px; }
    .fold-all { width: 22px; height: 20px; padding: 0; font-size: 13px; line-height: 1; color: var(--muted); background: none; border: 1px solid transparent; border-radius: 3px; cursor: pointer; }
    .fold-all:hover { color: var(--app-fg); background: var(--hover-bg); }
    .all-btn { height: 22px; padding: 0 8px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; cursor: pointer; }
    .all-btn:hover { background: var(--hover-bg); }
    .row.group .label { font-weight: 600; }
    .toggle { flex: none; width: 16px; height: 20px; margin: 0; padding: 0; border: none; background: none; color: var(--muted); font-size: 11px; line-height: 20px; cursor: pointer; }
    .toggle:hover { color: var(--app-fg); }
    .check { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; cursor: pointer; }
    input { flex: none; margin: 0; }
    .label { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .zero .label { color: var(--muted); }
    .icon { flex: none; width: 18px; height: 18px; object-fit: contain; }
    .dot { box-sizing: border-box; border-radius: 50%; border: 2px solid var(--accent); background: var(--surface); }
    .count { flex: none; min-width: 2.5em; text-align: right; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  `,
})
export class PoiTree {
  protected readonly i18n = inject(I18nService);
  protected readonly filter = inject(PoiFilterService);
  readonly #poi = inject(PoiService);
  protected readonly ready = computed(() => this.#poi.state() === 'ready');
  /** 木の代わりに出す文言(機能設計 §33.5)。null なら木を出す。 */
  protected readonly message = computed<string | null>(() => {
    switch (this.#poi.state()) {
      case 'closed':
        return this.i18n.t('poiTree.noSite');
      case 'loading':
        return this.i18n.t('poiTree.loading');
      case 'error':
        return this.i18n.t('poiTree.error');
      default:
        return this.filter.tree().length === 0 ? this.i18n.t('poiTree.empty') : null;
    }
  });

  protected iconOf(iconId: number | null): string | null {
    return iconId === null ? null : (this.#poi.iconUrls().get(iconId) ?? null);
  }

  /** チェックの既定の切り替えは使わず、状態から描き直す。 */
  #reset(e: Event): void {
    const input = e.target as HTMLInputElement;
    input.checked = !input.checked;
  }


  protected onGroup(group: PoiTreeGroup, e: Event): void {
    this.#reset(e);
    this.filter.toggleGroup(group);
  }

  protected onType(key: string, e: Event): void {
    this.#reset(e);
    this.filter.toggleType(key);
  }
}
