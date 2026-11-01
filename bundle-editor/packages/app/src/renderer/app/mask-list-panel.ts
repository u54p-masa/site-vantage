// マスクの一覧(機能設計 §2.22)。ボリュームの後に 2D マスクを並べ、効く範囲は今の鍵の数え上げの結果から作る。
import { ChangeDetectionStrategy, Component, computed, effect, inject, output, untracked } from '@angular/core';
import { maskListItems, type MaskListItem } from '../edit/mask-list.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MaskThumbService } from '../services/mask-thumb.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';

@Component({
  selector: 'be-mask-list-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="title" data-testid="mask-title">{{ i18n.t('maskList.title') }}</div>
    @if (items().length === 0) {
      <div class="empty" data-testid="mask-empty">{{ i18n.t('maskList.empty') }}</div>
    }
    @for (item of items(); track item.id) {
      <div
        class="item"
        role="button"
        tabindex="0"
        [attr.data-testid]="'mask-' + item.id"
        [attr.title]="item.tooltip"
        [class.selected]="edit.selection()?.id === item.id"
        (click)="choose.emit(item.id)"
        (dblclick)="jump.emit(item.id)"
        (keydown.enter)="choose.emit(item.id)"
        (keydown.space)="$event.preventDefault(); choose.emit(item.id)"
        (mouseenter)="hover.emit(item.id)"
        (mouseleave)="hover.emit(null)"
      >
        <span class="thumb" [attr.data-testid]="'mask-thumb-' + item.id" [attr.data-ready]="thumbs.urls().has(item.id)">
          @if (thumbs.urls().get(item.id); as url) {
            <img [src]="url" alt="" draggable="false" />
          } @else {
            <span class="thumb-kind">{{ kindText(item) }}</span>
          }
        </span>
        <span class="kind" [attr.title]="kindHint(item)">{{ kindText(item) }}</span>
        <span class="name">{{ item.name }}</span>
        <span class="process">{{ item.process }}</span>
        <button
          class="remove"
          [attr.data-testid]="'mask-remove-' + item.id"
          [title]="i18n.t('maskList.remove')"
          [attr.aria-label]="i18n.t('maskList.remove')"
          [disabled]="edit.readOnly()"
          (click)="$event.stopPropagation(); remove.emit(item.id)"
          (dblclick)="$event.stopPropagation()"
          (keydown)="$event.stopPropagation()"
        >
          <svg class="trash" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v5M9.5 6.5v5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <span class="range">{{ item.range }}</span>
      </div>
    }
  `,
  styles: `
    :host { display: block; overflow: auto; }
    .title { position: sticky; top: 0; z-index: 1; padding: 6px 10px; color: var(--text, inherit); font-weight: 600; background: var(--panel); border-bottom: 1px solid var(--line); }
    .empty { padding: 4px 10px; color: var(--muted); }
    /* 1 件 2 行: 種類・名前・処理・削除のボタン / 効く範囲(機能設計 §2.22)。長い文字は省略し、範囲の全文はツールチップに出す。
       行は中に削除のボタンを持つので button にせず div[role=button] にする(詳細設計 §4.22)。 */
    .item { display: grid; grid-template-columns: 48px auto minmax(0, 1fr) auto auto; grid-template-areas: 'thumb kind name process remove' 'thumb kind range range range'; align-items: baseline; align-content: center; gap: 0 8px; width: 100%; box-sizing: border-box; cursor: pointer; user-select: none; text-align: left; padding: 4px 10px; }
    .item:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
    .item:hover { background: var(--panel-2); }
    .item.selected { background: var(--accent); color: #fff; }
    .thumb { grid-area: thumb; align-self: center; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center; overflow: hidden; box-sizing: border-box; border: 1px solid var(--line); background: var(--panel-2); color: var(--muted); font-size: 11px; }
    .thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .thumb-kind { pointer-events: none; }
    .kind { grid-area: kind; color: var(--muted); font-size: 11px; }
    .name { grid-area: name; }
    .process { grid-area: process; }
    .range { grid-area: range; }
    /* 削除のボタンはカーソルを載せた項目と選択中の項目にだけ見せる。隠すときも列の幅は保つ。 */
    .remove { grid-area: remove; visibility: hidden; align-self: center; display: flex; border: none; background: transparent; padding: 2px; color: inherit; cursor: pointer; }
    .item:hover .remove, .item.selected .remove { visibility: visible; }
    .remove:disabled { opacity: 0.4; cursor: default; }
    .name, .range { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .process, .range { font-size: 11px; color: var(--muted); white-space: nowrap; }
    .item.selected .process, .item.selected .range, .item.selected .kind { color: #fff; }
    /* 追加のボタンは枠の一番上に置き、一覧をスクロールしても隠さない(機能設計 §2.22)。 */
  `,
})
export class MaskListPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly edit = inject(EditStore);
  readonly #session = inject(BundleSession);
  readonly #hits = inject(HitCountService);
  readonly #nav = inject(NavigationService);
  readonly #project = inject(ProjectStore);
  protected readonly thumbs = inject(MaskThumbService);
  /** クリック(と Enter・Space)で選ぶ・ダブルクリックで移る(§2.22)。どちらも項目の id。 */
  readonly choose = output<string>();
  readonly jump = output<string>();
  readonly hover = output<string | null>();
  /** 削除のボタン: 項目の id(§2.22)。行へは伝えない。 */
  readonly remove = output<string>();
  protected readonly items = computed(() => {
    const value = this.edit.value();
    const summary = this.#session.summary();
    if (value === null || summary === null) return [];
    return maskListItems(value, this.#hits.results(), summary, this.#hits.availability(), (k, p) => this.i18n.t(k, p));
  });

  constructor() {
    // bundle が替わったら捨て、プロジェクトのパスが決まったら隣のキャッシュを読む(§2.33.5)。
    effect(() => {
      this.#session.summary();
      untracked(() => this.thumbs.clear());
    });
    effect(() => {
      const path = this.#project.path();
      const client = this.#session.client();
      if (path !== null && client !== null && this.#session.summary() !== null) untracked(() => void this.thumbs.load(path));
    });
    // 値(確定した形)・表示の変化で合わせる(§2.33.4)。
    effect(() => {
      this.edit.value();
      this.#session.summary();
      this.#nav.mode();
      untracked(() => this.thumbs.sync());
    });
  }

  /** 種類の印: 水平のボリューム・垂直のボリューム(文字の「垂直」)・自由のボリューム(文字の「自由」)・2D マスク(詳細設計 §4.59)。 */
  protected kindText(item: MaskListItem): string {
    if (item.kind === 'mask2d') return this.i18n.t('maskList.kindMask2d');
    if (item.orientation === 'free') return this.i18n.t('maskList.kindVolumeFree');
    return item.orientation === 'vertical' ? this.i18n.t('maskList.kindVolumeVertical') : this.i18n.t('maskList.kindVolume');
  }

  /** 種類の印のツールチップ(ボリュームだけ。2D マスクは null)。 */
  protected kindHint(item: MaskListItem): string | null {
    if (item.kind === 'mask2d') return null;
    if (item.orientation === 'free') return this.i18n.t('maskList.kindVolumeFreeHint');
    return item.orientation === 'vertical' ? this.i18n.t('maskList.kindVolumeVerticalHint') : this.i18n.t('maskList.kindVolumeHint');
  }
}
