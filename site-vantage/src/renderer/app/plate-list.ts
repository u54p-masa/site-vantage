// プレートの記録の一覧・検索・絞り込み・区画のメニュー(機能設計 §15.11.3・§15.11.5・§15.11.7、詳細設計 §16.11.2)。
// 行は色・文字列(1 行で切る)・主な項目・確度の小札・確認の状態の印。末尾まで巻いたら 500 件ずつ足す。行を押すと詳細へ替わり、記録へ飛ぶ。
// 消すは確認のダイアログ(ConfirmRequests)で件数を出して確かめる。CSV は今の絞り込みの結果かサイトの全記録。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CONFIDENCES, PLACES, REVIEW_STATES, type PlateSort, type RecordSummary } from '../../shared/plate-api.ts';
import { groupDisplayName } from '../../shared/plate-group.ts';
import { labelColorHex } from '../ai/label-colors.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PlateRecordsService } from '../services/plate-records.service.ts';
import { ConfirmRequests } from './confirm-dialog.ts';
import { plateReasonText } from './plate-section.ts';

const SORTS: readonly PlateSort[] = ['updated', 'text', 'confidence'];
/** 末尾からこの px 以内まで巻いたら次を読む。 */
const MORE_MARGIN_PX = 40;

@Component({
  selector: 'sv-plate-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'menuOpen.set(false)' },
  template: `
    <div class="head">
      <span class="sub" data-testid="plate-records-title">{{ i18n.t('plates.records.title') }}</span>
      <span class="menu-wrap">
        <button type="button" class="icon" data-testid="plate-records-menu" [title]="i18n.t('plates.records.menu')" [attr.aria-label]="i18n.t('plates.records.menu')" (click)="menuOpen.set(!menuOpen())">⋮</button>
        @if (menuOpen()) {
          <div class="menu" role="menu" data-testid="plate-records-menu-items">
            <button type="button" role="menuitem" data-testid="plate-export-filter" (click)="exportCsv('filter')">{{ i18n.t('plates.records.exportFilter') }}</button>
            <button type="button" role="menuitem" data-testid="plate-export-all" (click)="exportCsv('all')">{{ i18n.t('plates.records.exportAll') }}</button>
            @if (records.filter().groupId !== null) {
              <button type="button" role="menuitem" class="danger" data-testid="plate-delete-group" (click)="deleteGroup()">{{ i18n.t('plates.records.deleteGroup') }}</button>
            }
            <button type="button" role="menuitem" class="danger" data-testid="plate-delete-all" (click)="deleteAll()">{{ i18n.t('plates.records.deleteAll') }}</button>
          </div>
        }
      </span>
    </div>
    <div class="field">
      <select data-testid="plate-filter-group" (change)="onGroup($event)">
        <option value="" [selected]="records.filter().groupId === null">{{ i18n.t('plates.records.allGroups') }}</option>
        @for (g of records.groups(); track g.groupId) {
          <option [value]="g.groupId" [selected]="records.filter().groupId === g.groupId">{{ name(g.name) }}</option>
        }
      </select>
      <label class="check">
        <input type="checkbox" data-testid="plate-markers-toggle" [checked]="markersShown()" (change)="onMarkers($event)" />
        {{ i18n.t('plates.records.markers') }}
      </label>
    </div>
    <input type="search" class="text" data-testid="plate-search" [maxLength]="100" [placeholder]="i18n.t('plates.records.search')" [value]="records.word()" (input)="records.setWord($any($event.target).value)" />
    <div class="chips" data-testid="plate-chips-confidence">
      @for (c of confidences; track c) {
        <button type="button" class="chip" [attr.data-testid]="'plate-chip-confidence-' + c" [class.on]="records.filter().confidence.includes(c)" [attr.aria-pressed]="records.filter().confidence.includes(c)" (click)="records.toggleChip('confidence', c)">{{ i18n.t('plates.confidence.' + c) }}</button>
      }
    </div>
    <div class="chips" data-testid="plate-chips-review">
      @for (r of reviews; track r) {
        <button type="button" class="chip" [attr.data-testid]="'plate-chip-review-' + r" [class.on]="records.filter().review.includes(r)" [attr.aria-pressed]="records.filter().review.includes(r)" (click)="records.toggleChip('review', r)">{{ i18n.t('plates.review.' + r) }}</button>
      }
      <button type="button" class="chip" data-testid="plate-chip-conflict" [class.on]="records.filter().conflictOnly" [attr.aria-pressed]="records.filter().conflictOnly" (click)="records.setFilter({ conflictOnly: !records.filter().conflictOnly })">{{ i18n.t('plates.records.conflictOnly') }}</button>
      <button type="button" class="chip" data-testid="plate-chip-excluded" [class.on]="records.filter().includeExcluded" [attr.aria-pressed]="records.filter().includeExcluded" (click)="records.setFilter({ includeExcluded: !records.filter().includeExcluded })">{{ i18n.t('plates.records.includeExcluded') }}</button>
    </div>
    <div class="chips" data-testid="plate-chips-place">
      @for (p of places; track p) {
        <button type="button" class="chip" [attr.data-testid]="'plate-chip-place-' + p" [class.on]="records.filter().place.includes(p)" [attr.aria-pressed]="records.filter().place.includes(p)" (click)="records.toggleChip('place', p)">{{ i18n.t('plates.place.' + p) }}</button>
      }
    </div>
    <div class="field">
      <span class="muted" data-testid="plate-count">{{ i18n.t('plates.records.count', { total: records.total(), shown: records.rows().length }) }}</span>
      <select class="sort" data-testid="plate-sort" (change)="records.setSort($any($event.target).value)">
        @for (s of sorts; track s) {
          <option [value]="s" [selected]="records.sort() === s">{{ i18n.t('plates.sort.' + s) }}</option>
        }
      </select>
    </div>
    @if (records.listError(); as e) {
      <div class="error" data-testid="plate-list-error">{{ i18n.t('plates.records.failed', { reason: i18n.t('errors.' + e) }) }}</div>
    }
    @if (notice(); as n) {
      <div class="muted" data-testid="plate-list-notice">{{ n }}</div>
    }
    <ul class="rows" data-testid="plate-list" (scroll)="onScroll($event)">
      @for (r of records.rows(); track r.id) {
        <li class="row" data-testid="plate-row" [attr.data-record-id]="r.id" [attr.data-confidence]="r.confidence" [attr.data-review]="r.review" [class.excluded]="r.state === 'excluded'" (click)="records.select(r.id, true)">
          <span class="swatch" [style.background]="color(r.color)"></span>
          <span class="text" data-testid="plate-row-text">{{ r.text === '' ? i18n.t('plates.records.unreadableText') : firstLine(r.text) }}</span>
          <span class="item" data-testid="plate-row-item">{{ r.mainItem ?? '' }}</span>
          <span class="badge" data-testid="plate-row-confidence" [attr.data-confidence]="r.confidence">{{ i18n.t('plates.confidence.' + r.confidence) }}</span>
          <span class="mark" data-testid="plate-row-review" [attr.data-review]="r.review" [title]="i18n.t('plates.review.' + r.review)">{{ reviewMark(r) }}</span>
        </li>
      } @empty {
        @if (!records.loading()) {
          <li class="muted" data-testid="plate-list-empty">{{ i18n.t('plates.records.empty') }}</li>
        }
      }
    </ul>
    @if (records.rows().length < records.total()) {
      <button type="button" class="btn btn-sm" data-testid="plate-more" [disabled]="records.loading()" (click)="records.loadMore()">{{ i18n.t('plates.records.more') }}</button>
    }
  `,
  styles: `
    :host { display: block; margin-top: 8px; }
    .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .sub { font-weight: 600; }
    .menu-wrap { position: relative; }
    .icon { padding: 0 6px; color: var(--app-fg); background: none; border: none; cursor: pointer; font-size: 14px; }
    .menu { position: absolute; right: 0; top: 100%; z-index: 10; display: flex; flex-direction: column; min-width: 180px; padding: 4px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15); }
    .menu button { padding: 4px 10px; text-align: left; color: var(--app-fg); background: none; border: none; cursor: pointer; }
    .menu button:hover { background: var(--hover-bg); }
    .menu .danger { color: var(--state-danger-text); }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .sort { flex: none; width: auto; margin-left: auto; }
    .check { display: inline-flex; align-items: center; gap: 4px; }
    .text { display: block; width: 100%; box-sizing: border-box; margin-bottom: 6px; padding: 4px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; font: inherit; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
    .chip { padding: 2px 8px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; cursor: pointer; font-size: 11px; }
    .chip.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .muted { margin: 2px 0; color: var(--muted); }
    .error { margin: 0 0 6px; color: var(--state-danger-text); }
    .rows { list-style: none; margin: 0 0 6px; padding: 0; max-height: 360px; overflow-y: auto; }
    .row { display: flex; align-items: center; gap: 6px; padding: 4px 2px; border-bottom: 1px solid var(--border); cursor: pointer; }
    .row:hover { background: var(--hover-bg); }
    .row.excluded { opacity: 0.5; }
    .swatch { flex: none; width: 10px; height: 10px; border-radius: 2px; }
    .row .text { flex: 1; width: auto; margin: 0; padding: 0; border: none; background: none; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .item { flex: none; max-width: 90px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--muted); }
    .badge { flex: none; padding: 0 6px; border: 1px solid var(--control-border); border-radius: 4px; font-size: 11px; }
    .badge[data-confidence='review'] { color: var(--state-warning-text); border-color: var(--state-warning-text); }
    .badge[data-confidence='unreadable'] { color: var(--muted); }
    .mark { flex: none; width: 14px; text-align: center; }
  `,
})
export class PlateList {
  protected readonly i18n = inject(I18nService);
  protected readonly records = inject(PlateRecordsService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly confidences = CONFIDENCES;
  protected readonly reviews = REVIEW_STATES;
  protected readonly places = PLACES;
  protected readonly sorts = SORTS;
  protected readonly menuOpen = signal(false);
  protected readonly notice = signal<string | null>(null);
  /** 印の表示: グループを選んでいればそのグループ、全グループなら全部が出ているか。 */
  protected readonly markersShown = computed(() => {
    const hidden = this.records.hiddenGroups();
    const g = this.records.filter().groupId;
    return g === null ? this.records.groups().every((x) => !hidden.has(x.groupId)) : !hidden.has(g);
  });

  protected color = (index: number): string => labelColorHex(index);
  protected name = (n: Parameters<typeof groupDisplayName>[0]): string => groupDisplayName(n, this.i18n.language() === 'en' ? 'en' : 'ja');
  protected firstLine = (text: string): string => text.split('\n')[0] ?? '';
  protected reviewMark = (r: RecordSummary): string => (r.review === 'confirmed' ? '✓' : r.review === 'edited' ? '✎' : '○');

  protected onGroup(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.records.setFilter({ groupId: v === '' ? null : v });
  }

  protected onMarkers(e: Event): void {
    const on = (e.target as HTMLInputElement).checked;
    const g = this.records.filter().groupId;
    const ids = g === null ? this.records.groups().map((x) => x.groupId) : [g];
    for (const id of ids) this.records.setGroupVisible(id, on);
  }

  protected onScroll(e: Event): void {
    const el = e.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - MORE_MARGIN_PX) void this.records.loadMore();
  }

  protected async exportCsv(scope: 'filter' | 'all'): Promise<void> {
    this.menuOpen.set(false);
    this.notice.set(null);
    const r = await this.records.exportCsv(scope);
    if ('written' in r) this.notice.set(this.i18n.t('plates.records.exported', { count: r.written }));
    else if (r.kind !== 'aborted') this.notice.set(this.i18n.t('plates.records.actionFailed', { reason: plateReasonText(r.reason, r.kind, (k, p) => this.i18n.t(k, p ?? {})) }));
  }

  protected async deleteGroup(): Promise<void> {
    this.menuOpen.set(false);
    const g = this.records.filter().groupId;
    if (g === null) return;
    const info = this.records.groups().find((x) => x.groupId === g);
    const ok = await this.#confirm.ask({
      title: this.i18n.t('plates.records.confirmDeleteTitle'),
      body: this.i18n.t('plates.records.confirmDeleteGroupBody', { name: info === undefined ? g : this.name(info.name), count: this.records.total() }),
      confirmLabel: this.i18n.t('plates.records.delete'),
    });
    if (ok) await this.#delete({ groupId: g });
  }

  protected async deleteAll(): Promise<void> {
    this.menuOpen.set(false);
    const ok = await this.#confirm.ask({
      title: this.i18n.t('plates.records.confirmDeleteTitle'),
      body: this.i18n.t('plates.records.confirmDeleteAllBody', { count: this.records.markerTotal() }),
      confirmLabel: this.i18n.t('plates.records.delete'),
    });
    if (ok) await this.#delete('all');
  }

  async #delete(target: Parameters<PlateRecordsService['deleteRecords']>[0]): Promise<void> {
    this.notice.set(null);
    const e = await this.records.deleteRecords(target);
    if (e !== null) this.notice.set(this.i18n.t('plates.records.actionFailed', { reason: plateReasonText(e.reason, e.kind, (k, p) => this.i18n.t(k, p ?? {})) }));
  }
}
