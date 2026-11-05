// 右パネルの POIツールの区画(機能設計 §26.4、詳細設計 §26.6)。一覧・絞り込み・選択・削除・位置登録・エクスポートと、ダイアログの入口を持つ。
// 一覧・選択・詳細・読み直しは PoiService(§9)のもの。POI を表示の切り替えは表示の設定からここへ移した(§26.4.2)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { NOTICE_POI_META, NOTICE_POIS, PoiService } from '../services/poi.service.ts';
import { PoiToolsService } from '../services/poi-tools.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { PoiBatchEditDialog } from './poi-batch-edit-dialog.ts';
import { PoiDetail } from './poi-detail.ts';
import { PoiFormatDialog } from './poi-format-dialog.ts';
import { PoiImportDialog } from './poi-import-dialog.ts';
import { PoiWritebackDialog } from './poi-writeback-dialog.ts';

/** コマンドバーのアイコン(16 × 16 の線画)。 */
export const POI_TOOL_ICONS = {
  refresh: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3',
  checkAll: 'M2.5 3.5h11v9h-11zM5 8l2 2 4-4',
  uncheckAll: 'M2.5 3.5h11v9h-11z',
  remove: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5',
  sortOriginal: 'M4 3v10M2 11l2 2 2-2M9 4h5M9 8h4M9 12h3',
  sortAsc: 'M4 3v10M2 11l2 2 2-2M9 4h3M9 8h4M9 12h5',
  sortDesc: 'M4 13V3M2 5l2-2 2 2M9 4h5M9 8h4M9 12h3',
  exportFile: 'M8 2v8M5 7l3 3 3-3M3 12v1.5h10V12',
  place: 'M8 14s-4-4.2-4-7.5a4 4 0 0 1 8 0C12 9.8 8 14 8 14zM8 5v3',
} as const;

@Component({
  selector: 'sv-poi-tools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PoiDetail, PoiFormatDialog, PoiWritebackDialog, PoiImportDialog, PoiBatchEditDialog],
  host: { 'data-testid': 'poi-tools' },
  template: `
    <div class="panel-head" data-testid="poi-tools-head">
      <span>{{ head() }}</span>
      <button type="button" class="cmd-btn" data-testid="poi-tools-refresh" [disabled]="!ready() || tools.busy()" [title]="i18n.t('poiTools.refresh')" [attr.aria-label]="i18n.t('poiTools.refresh')" (click)="tools.reload()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons.refresh" /></svg>
      </button>
    </div>
    @if (poi.state() !== 'closed') {
      <div class="toggles">
        <label class="check"><input type="checkbox" data-testid="show-pois" [checked]="showPois()" (change)="onShowPois($event)" /><span>{{ i18n.t('settings.showPois') }}</span></label>
        @if (ready()) {
          <label class="check"><input type="checkbox" data-testid="poi-unregistered" [checked]="tools.unregistered()" (change)="tools.unregistered.set($any($event.target).checked)" /><span>{{ i18n.t('poiTools.unregistered') }}</span></label>
          <label class="check"><input type="checkbox" data-testid="poi-locate" [checked]="tools.locate()" (change)="tools.setLocate($any($event.target).checked)" /><span>{{ i18n.t('poiTools.locate') }}</span></label>
        }
      </div>
    }
    @if (ready() && tools.locate()) {
      <div class="hint" data-testid="poi-locate-hint">
        <div>{{ i18n.t('poiTools.locateHint') }}</div>
        @if (tools.picked(); as p) {
          <div class="picked" data-testid="poi-locate-picked">{{ i18n.t('poiTools.picked', { x: p[0].toFixed(3), y: p[1].toFixed(3), z: p[2].toFixed(3) }) }}</div>
        }
      </div>
    }
    @if (ready()) {
      <div class="search"><input type="text" data-testid="poi-search" [placeholder]="i18n.t('poiTools.search')" [value]="tools.query()" (input)="tools.query.set($any($event.target).value)" /></div>
      <div class="cmds">
        <button type="button" class="cmd-btn" data-testid="poi-check-all" [disabled]="tools.busy() || tools.rows().length === 0" [title]="i18n.t('poiTools.checkAll')" [attr.aria-label]="i18n.t('poiTools.checkAll')" (click)="tools.checkAll()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons.checkAll" /></svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="poi-uncheck-all" [disabled]="tools.busy() || tools.checked().size === 0" [title]="i18n.t('poiTools.uncheckAll')" [attr.aria-label]="i18n.t('poiTools.uncheckAll')" (click)="tools.uncheckAll()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons.uncheckAll" /></svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="poi-delete" [disabled]="tools.busy() || tools.checked().size === 0" [title]="i18n.t('poiTools.delete')" [attr.aria-label]="i18n.t('poiTools.delete')" (click)="tools.remove()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons.remove" /></svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="poi-sort" [attr.data-sort]="tools.sort()" [title]="i18n.t('poiTools.sort.' + tools.sort())" [attr.aria-label]="i18n.t('poiTools.sort.' + tools.sort())" (click)="tools.cycleSort()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="sortIcon()" /></svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="poi-export" [disabled]="tools.busy() || tools.rows().length === 0" [title]="i18n.t('poiTools.export')" [attr.aria-label]="i18n.t('poiTools.export')" (click)="tools.exportFile()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons.exportFile" /></svg>
        </button>
        <span class="checked" data-testid="poi-checked-count">{{ i18n.t('poiTools.checked', { count: tools.checked().size }) }}</span>
      </div>
    }
    @if (tools.progress(); as p) {
      <div class="progress" data-testid="poi-tools-progress">{{ i18n.t('poiTools.progress', { done: p.done, total: p.total }) }}</div>
    }
    @if (tools.message(); as m) {
      <div class="message" [class.error]="m.kind === 'error'" data-testid="poi-tools-message">
        <span>{{ m.text }}</span>
        <button type="button" class="close" [attr.aria-label]="i18n.t('poiTools.dismiss')" (click)="tools.message.set(null)">×</button>
      </div>
    }
    @if (failure(); as f) {
      <div class="notice-box" data-testid="pois-error">
        {{ i18n.t('poiTools.failed', { reason: i18n.t('errors.' + f.kind) }) }}
        <button type="button" class="btn" data-testid="pois-retry" (click)="poi.retry()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    @if (metaFailure(); as f) {
      <div class="notice-box warn" data-testid="poi-meta-error">
        {{ i18n.t('poiTools.metaFailed', { reason: i18n.t('errors.' + f.kind) }) }}
        <button type="button" class="btn" data-testid="poi-meta-retry" (click)="poi.retry()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    <ul class="rows" data-testid="poi-tool-list">
      @if (ready()) {
        @for (r of tools.rows(); track r.id) {
          <li class="row" data-testid="poi-tool-row" [attr.data-poi-id]="r.id" [class.selected]="r.id === poi.selectedId()" (click)="poi.select(r.id)" (dblclick)="onDouble(r.id, r.unregistered)">
            <input type="checkbox" data-testid="poi-tool-check" [checked]="tools.checked().has(r.id)" [attr.aria-label]="r.title" (click)="$event.stopPropagation()" (change)="tools.toggleCheck(r.id, $any($event.target).checked)" />
            <span class="icon" aria-hidden="true">
              @if (poi.iconUrlOf(r.poi); as url) {
                <img [src]="url" alt="" />
              } @else {
                <span class="dot"></span>
              }
            </span>
            <span class="text">
              <span class="title" data-testid="poi-tool-title">{{ r.title }}</span>
              <span class="meta">{{ r.typeLabel }}{{ r.entityName === '' ? '' : ' ・ ' + r.entityName }}</span>
              @if (r.summary !== '') {
                <span class="summary">{{ r.summary }}</span>
              }
            </span>
            @if (tools.picked() !== null) {
              <button type="button" class="cmd-btn place" data-testid="poi-place" [disabled]="tools.busy()" [title]="i18n.t(r.unregistered ? 'poiTools.place' : 'poiTools.replace')" [attr.aria-label]="i18n.t(r.unregistered ? 'poiTools.place' : 'poiTools.replace')" (click)="$event.stopPropagation(); tools.place(r.id)">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="icons.place" /></svg>
              </button>
            }
          </li>
        }
      }
    </ul>
    @if (status(); as text) {
      <p class="status-text" data-testid="poi-tools-status">{{ text }}</p>
    }
    @if (poi.detail() !== null) {
      <div class="detail"><sv-poi-detail /></div>
    }
    @if (ready()) {
      <div class="footer">
        <button type="button" class="btn btn-sm" data-testid="poi-import" [disabled]="tools.busy()" (click)="tools.dialog.set('import')">{{ i18n.t('poiTools.import') }}</button>
        <button type="button" class="btn btn-sm" data-testid="poi-writeback" [disabled]="tools.busy()" (click)="tools.dialog.set('writeback')">{{ i18n.t('poiTools.writeback') }}</button>
        <button type="button" class="btn btn-sm" data-testid="poi-batch-edit" [disabled]="tools.busy()" (click)="openBatch()">{{ i18n.t('poiTools.batchEdit') }}</button>
      </div>
    }
    @if (tools.formatPrompt() !== null) {
      <sv-poi-format-dialog />
    }
    @switch (tools.dialog()) {
      @case ('writeback') {
        <sv-poi-writeback-dialog />
      }
      @case ('import') {
        <sv-poi-import-dialog />
      }
      @case ('batch') {
        <sv-poi-batch-edit-dialog />
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; flex: 1; }
    .cmd-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
    .cmd-btn:disabled { opacity: 0.4; cursor: default; }
    .toggles { flex: none; display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 6px 8px 0; font-size: 12px; }
    .check { display: flex; align-items: center; gap: 4px; cursor: pointer; }
    .hint { flex: none; margin: 6px 8px 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); background: var(--hover-bg); border-left: 3px solid var(--accent); border-radius: 2px; }
    .picked { margin-top: 2px; color: var(--muted); font-variant-numeric: tabular-nums; }
    .search { flex: none; padding: 6px 8px 0; }
    .search input { width: 100%; padding: 4px 8px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .cmds { flex: none; display: flex; align-items: center; gap: 4px; padding: 6px 8px; }
    .checked { margin-left: auto; font-size: 12px; color: var(--muted); }
    .progress { flex: none; padding: 0 8px 4px; font-size: 12px; color: var(--muted); }
    .message { flex: none; display: flex; align-items: flex-start; gap: 6px; margin: 0 8px 6px; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border: 1px solid var(--border); border-radius: 4px; }
    .message.error { color: var(--state-danger-text); border-color: var(--state-danger-text); }
    .message span { flex: 1; overflow-wrap: anywhere; }
    .message .close { padding: 0 4px; color: inherit; background: none; border: none; cursor: pointer; }
    .rows { flex: 1 1 0; min-height: 80px; overflow-y: auto; list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
    .row { display: flex; align-items: flex-start; gap: 6px; padding: 6px 8px; font-size: 13px; border-bottom: 1px solid var(--border); cursor: pointer; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
    .row input { flex: none; margin: 4px 0 0; }
    .icon { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; }
    .icon img { max-width: 20px; max-height: 20px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
    .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
    .title, .meta, .summary { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .meta, .summary { font-size: 11px; color: var(--muted); }
    .place { flex: none; color: var(--accent); }
    .detail { flex: 0 1 auto; max-height: 45%; overflow-y: auto; }
    .footer { flex: none; display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; border-top: 1px solid var(--border); }
  `,
})
export class PoiTools {
  protected readonly i18n = inject(I18nService);
  protected readonly poi = inject(PoiService);
  protected readonly tools = inject(PoiToolsService);
  readonly #settings = inject(SettingsService);
  readonly #notices = inject(NoticeService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly icons = POI_TOOL_ICONS;
  protected readonly ready = computed(() => this.poi.state() === 'ready');
  protected readonly showPois = computed(() => this.#settings.settings().showPois);
  protected readonly failure = computed(() => this.#notices.of(NOTICE_POIS));
  protected readonly metaFailure = computed(() => this.#notices.of(NOTICE_POI_META));
  protected readonly sortIcon = computed(() => (this.tools.sort() === 'asc' ? POI_TOOL_ICONS.sortAsc : this.tools.sort() === 'desc' ? POI_TOOL_ICONS.sortDesc : POI_TOOL_ICONS.sortOriginal));
  protected readonly head = computed(() => {
    if (!this.ready()) return this.i18n.t('poiTools.title');
    const total = this.tools.allRows().filter((r) => r.unregistered === this.tools.unregistered()).length;
    const shown = this.tools.rows().length;
    return shown === total ? this.i18n.t('poiTools.count', { count: total }) : this.i18n.t('poiTools.countFiltered', { shown, total });
  });
  protected readonly status = computed(() => {
    switch (this.poi.state()) {
      case 'closed':
        return this.i18n.t('poiTools.none');
      case 'off':
        return this.i18n.t('poiTools.off');
      case 'loading':
        return this.i18n.t('poiTools.loading');
      case 'ready':
        if (this.tools.allRows().length === 0) return this.i18n.t('poiTools.empty');
        return this.tools.rows().length === 0 ? this.i18n.t('poiTools.noMatch') : null;
      default:
        return null;
    }
  });

  constructor() {
    // 3D で選んだ POI の行を見える位置までスクロールする(描き直しの後)。
    effect(() => {
      const id = this.poi.selectedId();
      if (id === null) return;
      requestAnimationFrame(() => this.#host.nativeElement.querySelector(`[data-testid="poi-tool-row"][data-poi-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
    });
  }

  protected onShowPois(e: Event): void {
    void this.#settings.patch({ showPois: (e.target as HTMLInputElement).checked });
  }

  /** ダブルクリック: 選んで、見えるパノラマへ移る(見えなければ視点を寄せる。詳細設計 §39.4)。位置未登録の POI は選ぶだけ。 */
  protected onDouble(id: number, unregistered: boolean): void {
    if (unregistered) this.poi.select(id);
    else this.poi.jump(id);
  }

  protected openBatch(): void {
    if (this.tools.rows().length === 0) {
      this.tools.message.set({ kind: 'info', text: this.i18n.t('poiTools.batchNone') });
      return;
    }
    this.tools.dialog.set('batch');
  }
}
