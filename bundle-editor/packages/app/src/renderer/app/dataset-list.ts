// データセットとパノラマの一覧(機能設計 §2.8・§2.22 の「● N」)。開閉は dataset-open.ts(既定は畳み、今の地点を含むデータセットを広げる)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import type { SummaryPanorama } from '../../shared/summary.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { panoMarks } from '../edit/mask-list.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { NO_OPEN, openOf, toggled, withCurrent, type DatasetOpenState } from './dataset-open.ts';

@Component({
  selector: 'be-dataset-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="title">{{ i18n.t('list.title') }}</div>
    @if (groups().length === 0) {
      <div class="empty">{{ i18n.t('list.empty') }}</div>
    }
    @for (g of groups(); track g.position) {
      <div class="dataset" [attr.data-testid]="'dataset-' + g.position">
        <button class="head" (click)="toggle(g.position)">
          <span class="caret">{{ isOpen(g.position) ? '▾' : '▸' }}</span>
          <span class="name">{{ g.name }}</span>
          <span class="count">{{ i18n.t('list.count', { count: g.panoramas.length }) }}</span>
        </button>
        @if (isOpen(g.position)) {
          @for (p of g.panoramas; track p.key) {
            <button
              class="pano"
              [attr.data-testid]="'pano-' + p.key"
              [attr.data-key]="p.key"
              [class.selected]="p.key === nav.current()"
              [class.gray]="p.hidden || !p.hasNvr"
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
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; overflow: auto; background: var(--panel); border-right: 1px solid var(--line); }
    .title { padding: 8px 10px; color: var(--muted); font-weight: 600; position: sticky; top: 0; background: var(--panel); }
    .empty { padding: 8px 10px; color: var(--muted); }
    button { display: flex; width: 100%; gap: 6px; border: none; border-radius: 0; background: transparent; text-align: left; }
    .head { padding: 5px 8px; font-weight: 600; }
    .head .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { color: var(--muted); font-weight: normal; }
    .pano { padding: 3px 8px 3px 28px; font-variant-numeric: tabular-nums; }
    .pano:hover:not(:disabled) { background: var(--panel-2); }
    .pano.selected { background: var(--accent); color: #fff; }
    .gray { color: var(--muted); }
    .note { font-size: 11px; }
    .mark { margin-left: auto; color: var(--warn); font-size: 11px; }
  `,
})
export class DatasetList {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #host = inject(ElementRef<HTMLElement>);
  readonly #open = signal<DatasetOpenState>(NO_OPEN);
  readonly #edit = inject(EditStore);
  readonly #hits = inject(HitCountService);
  /** 効くマスクのある地点の「● N」(機能設計 §2.22)。 */
  protected readonly marks = computed(() => {
    const value = this.#edit.value();
    const summary = this.#session.summary();
    return value === null || summary === null ? new Map<string, number>() : panoMarks(value, this.#hits.results(), summary, this.#hits.availability());
  });

  protected readonly groups = computed(() => {
    const summary = this.#session.summary();
    if (summary === null) return [];
    return summary.datasets.map((d) => ({
      position: d.position,
      name: d.displayName,
      panoramas: summary.panoramas.filter((p: SummaryPanorama) => p.dataset === d.position),
    }));
  });

  constructor() {
    // 今の地点が替わるたびに、その地点を含むデータセットを広げ、行を見える範囲へ送る。
    // 開閉は今の地点の変化だけで追い(開閉と要約は untracked で読む)、利用者が畳んだものを地点が替わるまで広げ直さない。
    effect(() => {
      const key = this.nav.current();
      if (key === null) return;
      untracked(() => this.#open.set(withCurrent(this.#open(), this.#session.summary(), key)));
      requestAnimationFrame(() => {
        const el = (this.#host.nativeElement as HTMLElement).querySelector(`[data-key="${key}"]`);
        el?.scrollIntoView({ block: 'nearest' });
      });
    });
  }

  protected isOpen(position: number): boolean {
    return openOf(this.#open(), this.#session.summary()).has(position);
  }

  protected toggle(position: number): void {
    this.#open.set(toggled(this.#open(), this.#session.summary(), position));
  }
}
