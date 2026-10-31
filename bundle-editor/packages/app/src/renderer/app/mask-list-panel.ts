// マスクの一覧(機能設計 §2.22)。ボリュームの後に 2D マスクを並べ、効く範囲は今の鍵の数え上げの結果から作る。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { maskListItems } from '../edit/mask-list.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';

@Component({
  selector: 'be-mask-list-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="title">{{ i18n.t('maskList.title') }}</div>
    @if (items().length === 0) {
      <div class="empty" data-testid="mask-empty">{{ i18n.t('maskList.empty') }}</div>
    }
    @for (item of items(); track item.id) {
      <button
        class="item"
        [attr.data-testid]="'mask-' + item.id"
        [attr.title]="item.tooltip"
        [class.selected]="edit.selection()?.id === item.id"
        (click)="choose.emit(item.id)"
        (dblclick)="jump.emit(item.id)"
        (mouseenter)="hover.emit(item.id)"
        (mouseleave)="hover.emit(null)"
      >
        <span class="kind">{{ item.kind === 'volume' ? i18n.t('maskList.kindVolume') : i18n.t('maskList.kindMask2d') }}</span>
        <span class="name">{{ item.name }}</span>
        <span class="process">{{ item.process }}</span>
        <span class="range">{{ item.range }}</span>
      </button>
    }
    <div class="add">
      <button data-testid="add-volume" [disabled]="!canEdit()" (click)="addVolume()">{{ i18n.t('maskList.addVolume') }}</button>
      <button data-testid="add-mask2d" [disabled]="!canEdit()" (click)="addMask2d()">{{ i18n.t('maskList.addMask2d') }}</button>
    </div>
  `,
  styles: `
    :host { display: block; overflow: auto; }
    .title { padding: 8px 10px; color: var(--muted); font-weight: 600; }
    .empty { padding: 4px 10px; color: var(--muted); }
    /* 1 件 2 行: 種類・名前・処理 / 効く範囲(機能設計 §2.22)。長い文字は省略し、範囲の全文はツールチップに出す。 */
    .item { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: 'kind name process' 'kind range range'; align-items: baseline; gap: 0 8px; width: 100%; border: none; border-radius: 0; background: transparent; text-align: left; padding: 4px 10px; }
    .item:hover { background: var(--panel-2); }
    .item.selected { background: var(--accent); color: #fff; }
    .kind { grid-area: kind; color: var(--muted); font-size: 11px; }
    .name { grid-area: name; }
    .process { grid-area: process; }
    .range { grid-area: range; }
    .name, .range { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .process, .range { font-size: 11px; color: var(--muted); white-space: nowrap; }
    .item.selected .process, .item.selected .range, .item.selected .kind { color: #fff; }
    .add { display: flex; gap: 6px; padding: 6px 10px; }
  `,
})
export class MaskListPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly edit = inject(EditStore);
  readonly #nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #hits = inject(HitCountService);
  /** クリックで選ぶ・ダブルクリックで移る(§2.22)。どちらも項目の id。 */
  readonly choose = output<string>();
  readonly jump = output<string>();
  readonly hover = output<string | null>();
  protected readonly canEdit = computed(() => this.#session.summary() !== null && !this.edit.readOnly());
  protected readonly items = computed(() => {
    const value = this.edit.value();
    const summary = this.#session.summary();
    if (value === null || summary === null) return [];
    return maskListItems(value, this.#hits.results(), summary, this.#hits.availability(), (k, p) => this.i18n.t(k, p));
  });

  protected addVolume(): void {
    this.#nav.setMode('cloud');
    this.edit.setTool('volumeRect');
  }

  protected addMask2d(): void {
    this.#nav.setMode('pano');
    this.edit.setTool('maskRect');
  }
}
