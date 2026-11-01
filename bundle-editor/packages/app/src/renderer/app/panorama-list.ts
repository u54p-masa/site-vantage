// パノラマの一覧(左の列の下の枠。機能設計 §2.8・§2.22 の「● N」・詳細設計 §4.46)。上の枠(DatasetList)で選んでいるデータセットの地点を要約の順に並べる。
// 押すとその地点へ移り、今の地点の行を選ばれた状態にして見える範囲へ送る。1 つの階を選んでいるときは他の階の行を薄くする(並びからは外さない)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, untracked } from '@angular/core';
import type { SummaryPanorama } from '../../shared/summary.ts';
import { panoMarks } from '../edit/mask-list.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { isRowDimmed } from './dataset-open.ts';

@Component({
  selector: 'be-panorama-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (title(); as t) {
      <div class="title" data-testid="pano-list-title">{{ i18n.t('list.panoramasOf', { name: t }) }}</div>
    }
    @for (p of panoramas(); track p.key) {
      <button
        class="pano"
        [attr.data-testid]="'pano-' + p.key"
        [attr.data-key]="p.key"
        [class.selected]="p.key === nav.current()"
        [class.gray]="p.hidden || !p.hasNvr"
        [class.dim]="isRowDimmed(floor(), p.floor)"
        [disabled]="!p.hasNvr"
        (click)="nav.moveTo(p.key)"
      >
        {{ p.name }}
        @if (marks().get(p.key); as n) {
          <span class="mark" [attr.data-testid]="'mark-' + p.key">{{ i18n.t('maskList.mark', { count: n }) }}</span>
        }
        @if (p.hidden) {
          <span class="note">{{ i18n.t('list.hidden') }}</span>
        }
        @if (!p.hasNvr) {
          <span class="note">{{ i18n.t('list.noImage') }}</span>
        }
      </button>
    }
  `,
  styles: `
    :host { display: block; overflow: auto; background: var(--panel); }
    .title { padding: 8px 10px; color: var(--muted); font-weight: 600; position: sticky; top: 0; z-index: 1; background: var(--panel); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button { display: flex; width: 100%; gap: 6px; border: none; border-radius: 0; background: transparent; text-align: left; }
    .pano { padding: 3px 8px 3px 20px; font-variant-numeric: tabular-nums; }
    .pano:hover:not(:disabled) { background: var(--panel-2); }
    .pano.selected { background: var(--accent); color: #fff; }
    .gray { color: var(--muted); }
    .dim { opacity: 0.45; }
    .note { font-size: 11px; }
    .mark { margin-left: auto; color: var(--warn); font-size: 11px; }
  `,
})
export class PanoramaList {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #host = inject(ElementRef<HTMLElement>);
  readonly #edit = inject(EditStore);
  readonly #hits = inject(HitCountService);
  readonly #floors = inject(FloorService);
  /** 上の枠で選んでいるデータセットの位置(無ければ null)。 */
  readonly dataset = input<number | null>(null);
  protected readonly isRowDimmed = isRowDimmed;
  /** フロアセレクタの選択(全階は null)。 */
  protected readonly floor = computed(() => this.#floors.selectedFloors());
  /** 効くマスクのある地点の「● N」(機能設計 §2.22)。 */
  protected readonly marks = computed(() => {
    const value = this.#edit.value();
    const summary = this.#session.summary();
    return value === null || summary === null ? new Map<string, number>() : panoMarks(value, this.#hits.results(), summary, this.#hits.availability());
  });
  /** 見出しに出す選んでいるデータセットの表示名(無ければ null)。 */
  protected readonly title = computed(() => {
    const summary = this.#session.summary();
    const position = this.dataset();
    return summary?.datasets.find((d) => d.position === position)?.displayName ?? null;
  });
  /** 選んでいるデータセットの地点(要約の順)。 */
  protected readonly panoramas = computed((): readonly SummaryPanorama[] => {
    const summary = this.#session.summary();
    const position = this.dataset();
    return summary === null || position === null ? [] : summary.panoramas.filter((p) => p.dataset === position);
  });

  constructor() {
    // 今の地点か選んでいるデータセットが替わったら、今の地点の行が枠にあればそれを見える範囲へ送り、無ければ先頭へ戻す。
    effect(() => {
      const key = this.nav.current();
      this.dataset();
      untracked(() =>
        requestAnimationFrame(() => {
          const host = this.#host.nativeElement as HTMLElement;
          const el = key === null ? null : host.querySelector(`[data-key="${key}"]`);
          if (el) el.scrollIntoView({ block: 'nearest' });
          else host.scrollTop = 0;
        }),
      );
    });
  }
}
